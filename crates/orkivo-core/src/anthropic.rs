//! Minimal Anthropic Messages API streaming client. Raw HTTP, because there is no official
//! Rust SDK. Only the fields Orkivo uses are read; unknown events are ignored.
use crate::{Error, Result};
use futures_util::StreamExt;
use serde_json::Value;
use std::time::Duration;
use tokio_util::sync::CancellationToken;

pub const DEFAULT_BASE_URL: &str = "https://api.anthropic.com";
pub const API_VERSION: &str = "2026-10-21";
/// Server-side refusal fallback (`fallbacks: "default"`).
pub const FALLBACK_BETA: &str = "server-side-fallback-2026-07-01";
pub const MODEL: &str = "claude-opus-5-5";
const MAX_EVENT: usize = 1 << 20;
const MAX_ERROR_BODY: usize = 16 * 1024;

/// Splits a byte stream into SSE events and returns each event's `data` payload.
#[derive(Default)]
pub struct SseParser {
    buf: Vec<u8>,
}

impl SseParser {
    pub fn push(&mut self, chunk: &[u8]) -> Result<Vec<String>> {
        self.buf
            .extend(chunk.iter().copied().filter(|b| *b != b'\r'));
        let mut out = Vec::new();
        while let Some(i) = self.buf.windows(2).position(|w| w == b"\n\n") {
            let ev: Vec<u8> = self.buf.drain(..i + 2).collect();
            let text = String::from_utf8_lossy(&ev);
            let data: Vec<&str> = text
                .lines()
                .filter_map(|l| l.strip_prefix("data:"))
                .map(|d| d.strip_prefix(' ').unwrap_or(d))
                .collect();
            if !data.is_empty() {
                out.push(data.join("\n"));
            }
        }
        if self.buf.len() > MAX_EVENT {
            return Err(Error::Provider("stream event too large".into()));
        }
        Ok(out)
    }
}

#[derive(Debug, Default, Clone, PartialEq)]
pub struct Outcome {
    pub stop_reason: Option<String>,
    pub refusal_category: Option<String>,
    /// The model that produced the reply (differs from the requested one after a fallback).
    pub served_model: Option<String>,
    pub input_tokens: Option<i64>,
    pub output_tokens: Option<i64>,
    pub cancelled: bool,
}

/// Applies one event. Returns true on `message_stop`.
fn apply(data: &str, out: &mut Outcome, on_text: &mut impl FnMut(&str)) -> Result<bool> {
    let v: Value =
        serde_json::from_str(data).map_err(|_| Error::Provider("malformed stream event".into()))?;
    match v["type"].as_str().unwrap_or_default() {
        "message_start" => {
            out.served_model = v["message"]["model"].as_str().map(Into::into);
            out.input_tokens = v["message"]["usage"]["input_tokens"].as_i64();
        }
        "content_block_start" if v["content_block"]["type"] == "fallback" => {
            out.served_model = v["content_block"]["to"]["model"].as_str().map(Into::into);
        }
        "content_block_delta" if v["delta"]["type"] == "text_delta" => {
            on_text(v["delta"]["text"].as_str().unwrap_or_default());
        }
        "message_delta" => {
            out.stop_reason = v["delta"]["stop_reason"].as_str().map(Into::into);
            out.refusal_category = v["delta"]["stop_details"]["category"]
                .as_str()
                .map(Into::into);
            out.output_tokens = v["usage"]["output_tokens"].as_i64().or(out.output_tokens);
        }
        "message_stop" => return Ok(true),
        "error" => return Err(Error::Provider(describe(&v["error"], None))),
        _ => {}
    }
    Ok(false)
}

fn describe(err: &Value, status: Option<u16>) -> String {
    let kind = err["type"].as_str().unwrap_or("error");
    let msg = err["message"].as_str().unwrap_or("no details");
    match status {
        Some(s) => format!("Anthropic API {s} {kind}: {msg}"),
        None => format!("Anthropic API {kind}: {msg}"),
    }
}

fn net(e: reqwest::Error) -> Error {
    Error::Provider(format!("network error: {}", e.without_url()))
}

/// Turns a non-2xx response into a `Provider` error with the status and request id.
async fn http_error(resp: reqwest::Response) -> Result<reqwest::Response> {
    let status = resp.status();
    if status.is_success() {
        return Ok(resp);
    }
    let id = resp
        .headers()
        .get("request-id")
        .and_then(|h| h.to_str().ok())
        .map(|s| format!(" (request-id {s})"))
        .unwrap_or_default();
    let bytes = resp.bytes().await.unwrap_or_default();
    let v: Value =
        serde_json::from_slice(&bytes[..bytes.len().min(MAX_ERROR_BODY)]).unwrap_or_default();
    Err(Error::Provider(
        describe(&v["error"], Some(status.as_u16())) + &id,
    ))
}

pub struct Client {
    http: reqwest::Client,
    base_url: String,
}

impl Client {
    pub fn new(base_url: &str) -> Result<Self> {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            // The API sends `ping` events, so a long silence means a dead connection.
            .read_timeout(Duration::from_secs(300))
            .build()
            .map_err(net)?;
        Ok(Self {
            http,
            base_url: base_url.trim_end_matches('/').to_owned(),
        })
    }

    /// Checks a key with `GET /v1/models`, which lists models and runs no inference.
    pub async fn check_key(&self, key: &str) -> Result<()> {
        let resp = self
            .http
            .get(format!("{}/v1/models?limit=1", self.base_url))
            .header("x-api-key", key)
            .header("anthropic-version", API_VERSION)
            .timeout(Duration::from_secs(20))
            .send()
            .await
            .map_err(net)?;
        http_error(resp).await.map(drop)
    }

    /// Lists the models this key can use (`GET /v1/models`, newest first; no inference).
    pub async fn list_models(&self, key: &str) -> Result<Vec<crate::usage::ModelInfo>> {
        let resp = self
            .http
            .get(format!("{}/v1/models?limit=1000", self.base_url))
            .header("x-api-key", key)
            .header("anthropic-version", API_VERSION)
            .timeout(Duration::from_secs(20))
            .send()
            .await
            .map_err(net)?;
        let body: Value = http_error(resp).await?.json().await.map_err(net)?;
        Ok(body["data"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|model| {
                let id = model["id"].as_str()?;
                Some(crate::usage::ModelInfo {
                    id: id.into(),
                    display_name: model["display_name"].as_str().unwrap_or(id).into(),
                    is_default: false,
                })
            })
            .collect())
    }

    /// Streams one request. Cancelling drops the connection and returns the outcome so far
    /// with `cancelled: true`; tokens generated before that may still be billed.
    pub async fn stream(
        &self,
        key: &str,
        body: &Value,
        cancel: &CancellationToken,
        mut on_text: impl FnMut(&str),
    ) -> Result<Outcome> {
        let mut out = Outcome::default();
        let req = self
            .http
            .post(format!("{}/v1/messages", self.base_url))
            .header("x-api-key", key)
            .header("anthropic-version", API_VERSION)
            .header("anthropic-beta", FALLBACK_BETA)
            .json(body);
        let resp = tokio::select! {
            _ = cancel.cancelled() => { out.cancelled = true; return Ok(out) }
            r = req.send() => r.map_err(net)?,
        };
        let resp = http_error(resp).await?;
        let mut stream = resp.bytes_stream();
        let mut parser = SseParser::default();
        loop {
            let chunk = tokio::select! {
                _ = cancel.cancelled() => { out.cancelled = true; return Ok(out) }
                c = stream.next() => c,
            };
            match chunk {
                None => {
                    return Err(Error::Provider(
                        "the response stream ended before it was complete".into(),
                    ));
                }
                Some(Err(e)) => return Err(net(e)),
                Some(Ok(bytes)) => {
                    for data in parser.push(&bytes)? {
                        if apply(&data, &mut out, &mut on_text)? {
                            return Ok(out);
                        }
                    }
                }
            }
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    pub fn sse(events: &[&str]) -> String {
        events
            .iter()
            .map(|d| format!("event: x\r\ndata: {d}\r\n\r\n"))
            .collect()
    }

    pub const HAPPY: &[&str] = &[
        r#"{"type":"message_start","message":{"model":"claude-opus-5-5","usage":{"input_tokens":12}}}"#,
        r#"{"type":"ping"}"#,
        r#"{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}"#,
        r#"{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hel"}}"#,
        r#"{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"lo ✓"}}"#,
        r#"{"type":"content_block_stop","index":0}"#,
        r#"{"type":"message_delta","delta":{"stop_reason":"end_turn","stop_details":null},"usage":{"output_tokens":5}}"#,
        r#"{"type":"message_stop"}"#,
    ];

    /// One-shot loopback HTTP server. Writes `status` + body in small pieces (to exercise
    /// chunk splitting), optionally stalling before the end. Returns the base URL and the
    /// raw request it received.
    pub async fn fake_server(
        status: &'static str,
        body: String,
        stall: bool,
    ) -> (String, tokio::task::JoinHandle<String>) {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", l.local_addr().unwrap());
        let h = tokio::spawn(async move {
            let (mut s, _) = l.accept().await.unwrap();
            let mut req = Vec::new();
            let mut buf = [0u8; 8192];
            loop {
                let n = s.read(&mut buf).await.unwrap();
                req.extend_from_slice(&buf[..n]);
                let text = String::from_utf8_lossy(&req);
                if let Some(i) = text.find("\r\n\r\n") {
                    let len: usize = text
                        .lines()
                        .find_map(|l| {
                            l.to_ascii_lowercase()
                                .strip_prefix("content-length: ")
                                .map(|v| v.trim().parse().unwrap())
                        })
                        .unwrap_or(0);
                    if req.len() >= i + 4 + len {
                        break;
                    }
                }
            }
            let head = format!(
                "HTTP/1.1 {status}\r\ncontent-type: text/event-stream\r\nrequest-id: req_test\r\nconnection: close\r\n\r\n"
            );
            s.write_all(head.as_bytes()).await.unwrap();
            for piece in body.as_bytes().chunks(7) {
                if s.write_all(piece).await.is_err() {
                    break;
                }
                s.flush().await.ok();
            }
            if stall {
                tokio::time::sleep(Duration::from_secs(30)).await;
            }
            String::from_utf8_lossy(&req).into_owned()
        });
        (url, h)
    }

    #[test]
    fn parser_handles_split_chunks_crlf_and_multiline_data() {
        let mut p = SseParser::default();
        assert!(p.push(b"event: a\r\nda").unwrap().is_empty());
        assert_eq!(
            p.push(b"ta: {\"x\":1}\r\n\r\n: comment\n\n").unwrap(),
            vec!["{\"x\":1}"]
        );
        assert_eq!(p.push(b"data: a\ndata: b\n\n").unwrap(), vec!["a\nb"]);
        assert!(p.push(&vec![b'x'; MAX_EVENT + 1]).is_err());
    }

    #[tokio::test]
    async fn streams_text_usage_and_sends_documented_headers() {
        let (url, h) = fake_server("200 OK", sse(HAPPY), false).await;
        let c = Client::new(&url).unwrap();
        let mut text = String::new();
        let out = c
            .stream(
                "sk-test",
                &serde_json::json!({"a": 1}),
                &CancellationToken::new(),
                |t| text.push_str(t),
            )
            .await
            .unwrap();
        assert_eq!(text, "Hello ✓");
        assert_eq!(out.stop_reason.as_deref(), Some("end_turn"));
        assert_eq!((out.input_tokens, out.output_tokens), (Some(12), Some(5)));
        assert!(!out.cancelled);
        let req = h.await.unwrap().to_ascii_lowercase();
        assert!(req.starts_with("post /v1/messages "));
        for hdr in [
            "x-api-key: sk-test",
            "anthropic-version: 2026-10-21",
            "anthropic-beta: server-side-fallback-2026-07-01",
            "content-type: application/json",
        ] {
            assert!(req.contains(hdr), "{hdr}");
        }
    }

    #[tokio::test]
    async fn refusal_and_fallback_are_reported() {
        let events = [
            r#"{"type":"message_start","message":{"model":"claude-opus-5-5","usage":{"input_tokens":3}}}"#,
            r#"{"type":"content_block_start","index":0,"content_block":{"type":"fallback","from":{"model":"claude-opus-5-5"},"to":{"model":"claude-opus-4-8"},"trigger":{"type":"refusal","category":"cyber"}}}"#,
            r#"{"type":"content_block_stop","index":0}"#,
            r#"{"type":"message_delta","delta":{"stop_reason":"refusal","stop_details":{"type":"refusal","category":"bio","explanation":"x"}},"usage":{"output_tokens":0}}"#,
            r#"{"type":"message_stop"}"#,
        ];
        let (url, _h) = fake_server("200 OK", sse(&events), false).await;
        let out = Client::new(&url)
            .unwrap()
            .stream(
                "k",
                &serde_json::json!({}),
                &CancellationToken::new(),
                |_| {},
            )
            .await
            .unwrap();
        assert_eq!(out.served_model.as_deref(), Some("claude-opus-4-8"));
        assert_eq!(out.stop_reason.as_deref(), Some("refusal"));
        assert_eq!(out.refusal_category.as_deref(), Some("bio"));
    }

    #[tokio::test]
    async fn http_and_stream_errors_never_include_the_key() {
        let body = r#"{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}"#;
        let (url, _h) = fake_server("401 Unauthorized", body.into(), false).await;
        let e = Client::new(&url)
            .unwrap()
            .stream(
                "sk-secret-value",
                &serde_json::json!({}),
                &CancellationToken::new(),
                |_| {},
            )
            .await
            .unwrap_err();
        assert_eq!(e.code(), "PROVIDER_ERROR");
        let m = e.to_string();
        assert!(
            m.contains("401 authentication_error") && m.contains("req_test"),
            "{m}"
        );
        assert!(!m.contains("sk-secret-value"));

        let events = [
            HAPPY[0],
            r#"{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}"#,
        ];
        let (url, _h) = fake_server("200 OK", sse(&events), false).await;
        let e = Client::new(&url)
            .unwrap()
            .stream(
                "k",
                &serde_json::json!({}),
                &CancellationToken::new(),
                |_| {},
            )
            .await
            .unwrap_err();
        assert!(e.to_string().contains("overloaded_error"));

        // Connection closed mid-stream, before message_stop.
        let (url, _h) = fake_server("200 OK", sse(&HAPPY[..4]), false).await;
        let mut text = String::new();
        let e = Client::new(&url)
            .unwrap()
            .stream(
                "k",
                &serde_json::json!({}),
                &CancellationToken::new(),
                |t| text.push_str(t),
            )
            .await
            .unwrap_err();
        assert!(e.to_string().contains("ended before"));
        assert_eq!(text, "Hel");
    }

    #[tokio::test]
    async fn list_models_returns_ids_and_names() {
        let body = r#"{"data":[{"id":"claude-x-1","display_name":"Claude X"},{"id":"claude-y"}],"has_more":false}"#;
        let (url, req) = fake_server("200 OK", body.into(), false).await;
        let models = Client::new(&url)
            .unwrap()
            .list_models("sk-test")
            .await
            .unwrap();
        assert!(req.await.unwrap().starts_with("GET /v1/models?limit=1000 "));
        assert_eq!(models.len(), 2);
        assert_eq!(
            (models[0].id.as_str(), models[0].display_name.as_str()),
            ("claude-x-1", "Claude X")
        );
        assert_eq!(models[1].display_name, "claude-y");
    }

    #[tokio::test]
    async fn check_key_uses_the_models_endpoint_and_reports_401() {
        let (url, req) = fake_server("200 OK", r#"{"data":[]}"#.into(), false).await;
        Client::new(&url)
            .unwrap()
            .check_key("sk-test")
            .await
            .unwrap();
        let req = req.await.unwrap();
        assert!(req.starts_with("GET /v1/models?limit=1 "), "{req}");
        assert!(req.contains("x-api-key: sk-test"));

        let body = r#"{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}"#;
        let (url, _) = fake_server("401 Unauthorized", body.into(), false).await;
        let e = Client::new(&url)
            .unwrap()
            .check_key("sk-bad")
            .await
            .unwrap_err();
        assert_eq!(e.code(), "PROVIDER_ERROR");
        assert!(e.to_string().contains("401") && !e.to_string().contains("sk-bad"));
    }

    #[tokio::test]
    async fn cancel_drops_a_stalled_stream_and_keeps_partial_text() {
        let (url, _h) = fake_server("200 OK", sse(&HAPPY[..4]), true).await;
        let c = Client::new(&url).unwrap();
        let cancel = CancellationToken::new();
        let mut text = String::new();
        let c2 = cancel.clone();
        let out = c
            .stream("k", &serde_json::json!({}), &cancel, |t| {
                text.push_str(t);
                c2.cancel();
            })
            .await
            .unwrap();
        assert!(out.cancelled);
        assert_eq!(text, "Hel");
    }
}
