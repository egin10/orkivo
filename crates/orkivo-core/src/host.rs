//! Orkivo Host listener (ADR 0009): WebSocket over TLS with a pinned self-signed certificate.
//! Every connection must authenticate with a paired device key in its first message, or it is
//! closed. Nothing here starts on its own: the caller decides when the Host runs.
use crate::{Error, Result};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::Semaphore;
use tokio_rustls::rustls::{self, pki_types};
use tokio_rustls::{TlsAcceptor, TlsConnector};
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
use tokio_tungstenite::tungstenite::protocol::{CloseFrame, WebSocketConfig};
use tokio_tungstenite::tungstenite::{Message, http::StatusCode};
use tokio_util::sync::CancellationToken;

/// Time a client has to finish TLS, the WebSocket upgrade and send its key.
pub const AUTH_TIMEOUT: Duration = Duration::from_secs(5);
/// Largest message a client may send (ADR 0009).
pub const MAX_MESSAGE: usize = 64 * 1024;
const MAX_CONNECTIONS: usize = 16;

/// Checks a device key. Phase 07 P7-03 backs this with paired devices.
pub trait DeviceAuth: Send + Sync {
    /// Returns the device id for a valid key.
    fn verify(&self, key: &str) -> Option<String>;
}

/// No paired devices: every request is refused.
pub struct NoDevices;
impl DeviceAuth for NoDevices {
    fn verify(&self, _: &str) -> Option<String> {
        None
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
enum ClientMsg {
    Auth { key: String },
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum HostMsg {
    Ready,
}

/// Refuses addresses that would expose the Host beyond the one interface the user chose.
pub fn check_bind(addr: SocketAddr) -> Result<()> {
    let ip = addr.ip();
    if ip.is_unspecified() || ip.is_multicast() {
        return Err(Error::InvalidInput(
            "choose one address of this machine, such as its Tailscale IP; listening on all interfaces is not allowed".into(),
        ));
    }
    if ip.is_loopback() && !cfg!(test) {
        return Err(Error::InvalidInput(
            "a loopback address cannot be reached from another device".into(),
        ));
    }
    Ok(())
}

/// The Host's TLS certificate and key. Clients pin `fingerprint`.
pub struct HostIdentity {
    cert: pki_types::CertificateDer<'static>,
    key: Vec<u8>,
    pub fingerprint: String,
}

impl HostIdentity {
    /// shortcut: generated per start and held in memory; P7-03 stores the key in the OS
    /// credential store so pinned fingerprints survive a restart.
    pub fn generate() -> Result<Self> {
        let c = rcgen::generate_simple_self_signed(vec!["orkivo-host".into()])
            .map_err(|_| Error::Io("could not create the Host certificate".into()))?;
        let cert = c.cert.der().clone();
        Ok(Self {
            fingerprint: fingerprint(&cert),
            cert,
            key: c.signing_key.serialize_der(),
        })
    }
}

/// Lowercase hex SHA-256 of a DER certificate.
pub fn fingerprint(der: &[u8]) -> String {
    Sha256::digest(der)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn provider() -> Arc<rustls::crypto::CryptoProvider> {
    Arc::new(rustls::crypto::aws_lc_rs::default_provider())
}

fn tls_err(_: rustls::Error) -> Error {
    Error::Io("TLS setup failed".into())
}

/// A running Host. Dropping it or calling `stop` closes the listener and every connection.
pub struct Host {
    addr: SocketAddr,
    stop: CancellationToken,
}

impl Host {
    pub async fn start(
        addr: SocketAddr,
        id: HostIdentity,
        auth: Arc<dyn DeviceAuth>,
    ) -> Result<Host> {
        check_bind(addr)?;
        let config = rustls::ServerConfig::builder_with_provider(provider())
            .with_safe_default_protocol_versions()
            .map_err(tls_err)?
            .with_no_client_auth()
            .with_single_cert(
                vec![id.cert],
                pki_types::PrivateKeyDer::Pkcs8(id.key.into()),
            )
            .map_err(tls_err)?;
        let listener = TcpListener::bind(addr).await.map_err(|e| {
            if e.kind() == std::io::ErrorKind::AddrNotAvailable {
                Error::InvalidInput(format!("{} is not an address of this machine", addr.ip()))
            } else {
                Error::from(e)
            }
        })?;
        let addr = listener.local_addr()?;
        let stop = CancellationToken::new();
        tokio::spawn(accept_loop(
            listener,
            TlsAcceptor::from(Arc::new(config)),
            auth,
            stop.clone(),
        ));
        Ok(Host { addr, stop })
    }

    pub fn local_addr(&self) -> SocketAddr {
        self.addr
    }

    pub fn stop(&self) {
        self.stop.cancel();
    }
}

impl Drop for Host {
    fn drop(&mut self) {
        self.stop.cancel();
    }
}

async fn accept_loop(
    listener: TcpListener,
    tls: TlsAcceptor,
    auth: Arc<dyn DeviceAuth>,
    stop: CancellationToken,
) {
    let slots = Arc::new(Semaphore::new(MAX_CONNECTIONS));
    loop {
        let (tcp, _peer) = tokio::select! {
            _ = stop.cancelled() => return,
            r = listener.accept() => match r { Ok(c) => c, Err(_) => continue },
        };
        // Over the limit: drop the socket instead of queueing work.
        let Ok(slot) = slots.clone().try_acquire_owned() else {
            continue;
        };
        let (tls, auth, stop) = (tls.clone(), auth.clone(), stop.clone());
        tokio::spawn(async move {
            tokio::select! {
                _ = stop.cancelled() => {}
                _ = serve(tcp, tls, auth) => {}
            }
            drop(slot);
        });
    }
}

fn ws_config() -> WebSocketConfig {
    WebSocketConfig::default()
        .max_message_size(Some(MAX_MESSAGE))
        .max_frame_size(Some(MAX_MESSAGE))
}

async fn serve(tcp: TcpStream, tls: TlsAcceptor, auth: Arc<dyn DeviceAuth>) {
    let handshake = async {
        let stream = tls.accept(tcp).await.ok()?;
        // Browsers always send Origin; the Orkivo client never does (ADR 0009).
        let no_origin =
            |req: &Request, res: Response| -> std::result::Result<Response, ErrorResponse> {
                if req.headers().contains_key("origin") {
                    let mut e = ErrorResponse::new(None);
                    *e.status_mut() = StatusCode::FORBIDDEN;
                    return Err(e);
                }
                Ok(res)
            };
        let mut ws =
            tokio_tungstenite::accept_hdr_async_with_config(stream, no_origin, Some(ws_config()))
                .await
                .ok()?;
        let first = ws.next().await;
        let device = match first {
            Some(Ok(Message::Text(t))) => match serde_json::from_str::<ClientMsg>(&t) {
                Ok(ClientMsg::Auth { key }) => auth.verify(&key),
                Err(_) => None,
            },
            _ => None,
        };
        Some((ws, device))
    };
    let Ok(Some((mut ws, device))) = tokio::time::timeout(AUTH_TIMEOUT, handshake).await else {
        return;
    };
    if device.is_none() {
        let _ = ws
            .close(Some(CloseFrame {
                code: CloseCode::Policy,
                reason: "unauthorized".into(),
            }))
            .await;
        return;
    }
    let ready = serde_json::to_string(&HostMsg::Ready).expect("static message");
    if ws.send(Message::text(ready)).await.is_err() {
        return;
    }
    // shortcut: no requests are defined yet (P7-04 adds monitoring); anything but a close ends it.
    while let Some(Ok(m)) = ws.next().await {
        if !matches!(m, Message::Ping(_) | Message::Pong(_)) {
            break;
        }
    }
    let _ = ws.close(None).await;
}

/// Client TLS config that accepts only the certificate with this fingerprint (no CA, no name).
pub fn pinned_client(fingerprint: &str) -> Result<TlsConnector> {
    let config = rustls::ClientConfig::builder_with_provider(provider())
        .with_safe_default_protocol_versions()
        .map_err(tls_err)?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(Pinned {
            fingerprint: fingerprint.to_ascii_lowercase(),
            algs: provider().signature_verification_algorithms,
        }))
        .with_no_client_auth();
    Ok(TlsConnector::from(Arc::new(config)))
}

#[derive(Debug)]
struct Pinned {
    fingerprint: String,
    algs: rustls::crypto::WebPkiSupportedAlgorithms,
}

impl rustls::client::danger::ServerCertVerifier for Pinned {
    fn verify_server_cert(
        &self,
        end_entity: &pki_types::CertificateDer<'_>,
        _: &[pki_types::CertificateDer<'_>],
        _: &pki_types::ServerName<'_>,
        _: &[u8],
        _: pki_types::UnixTime,
    ) -> std::result::Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
        if fingerprint(end_entity) == self.fingerprint {
            Ok(rustls::client::danger::ServerCertVerified::assertion())
        } else {
            Err(rustls::Error::General(
                "Host certificate does not match the paired one".into(),
            ))
        }
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &pki_types::CertificateDer<'_>,
        dss: &rustls::DigitallySignedStruct,
    ) -> std::result::Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(message, cert, dss, &self.algs)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &pki_types::CertificateDer<'_>,
        dss: &rustls::DigitallySignedStruct,
    ) -> std::result::Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(message, cert, dss, &self.algs)
    }

    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
        self.algs.supported_schemes()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio_tungstenite::tungstenite::client::IntoClientRequest;

    struct OneKey;
    impl DeviceAuth for OneKey {
        fn verify(&self, key: &str) -> Option<String> {
            (key == "good-key").then(|| "dev1".into())
        }
    }

    async fn host(auth: Arc<dyn DeviceAuth>) -> (Host, String) {
        let id = HostIdentity::generate().unwrap();
        let fp = id.fingerprint.clone();
        let h = Host::start("127.0.0.1:0".parse().unwrap(), id, auth)
            .await
            .unwrap();
        (h, fp)
    }

    type Ws = tokio_tungstenite::WebSocketStream<tokio_rustls::client::TlsStream<TcpStream>>;

    async fn connect(h: &Host, fp: &str, origin: bool) -> Result<Ws> {
        let tcp = TcpStream::connect(h.local_addr()).await?;
        let name = pki_types::ServerName::try_from("orkivo-host").unwrap();
        let tls = pinned_client(fp)?
            .connect(name, tcp)
            .await
            .map_err(|e| Error::Io(e.to_string()))?;
        let mut req = format!("wss://{}/", h.local_addr())
            .into_client_request()
            .unwrap();
        if origin {
            req.headers_mut()
                .insert("origin", "https://example.com".parse().unwrap());
        }
        let (ws, _) = tokio_tungstenite::client_async(req, tls)
            .await
            .map_err(|e| Error::Io(e.to_string()))?;
        Ok(ws)
    }

    async fn auth_reply(ws: &mut Ws, msg: &str) -> Option<Message> {
        ws.send(Message::text(msg)).await.unwrap();
        ws.next().await.and_then(|m| m.ok())
    }

    fn is_policy_close(m: Option<Message>) -> bool {
        matches!(m, Some(Message::Close(Some(f))) if f.code == CloseCode::Policy)
    }

    #[test]
    fn binding_to_all_interfaces_is_refused() {
        for a in ["0.0.0.0:7000", "[::]:7000", "224.0.0.1:7000"] {
            assert_eq!(
                check_bind(a.parse().unwrap()).unwrap_err().code(),
                "INVALID_INPUT"
            );
        }
        assert!(check_bind("100.64.1.2:7000".parse().unwrap()).is_ok());
    }

    #[tokio::test]
    async fn an_address_not_on_this_machine_is_refused() {
        let id = HostIdentity::generate().unwrap();
        // TEST-NET-3 (RFC 5737): never assigned to a local interface.
        let e = Host::start("203.0.113.7:0".parse().unwrap(), id, Arc::new(NoDevices))
            .await
            .err()
            .unwrap();
        assert_eq!(e.code(), "INVALID_INPUT");
    }

    #[tokio::test]
    async fn unpaired_requests_are_refused() {
        let (h, fp) = host(Arc::new(NoDevices)).await;
        let mut ws = connect(&h, &fp, false).await.unwrap();
        assert!(is_policy_close(
            auth_reply(&mut ws, r#"{"type":"auth","key":"good-key"}"#).await
        ));
    }

    #[tokio::test]
    async fn wrong_key_or_other_first_message_is_refused() {
        let (h, fp) = host(Arc::new(OneKey)).await;
        for msg in [
            r#"{"type":"auth","key":"bad"}"#,
            r#"{"type":"stop","session":"x"}"#,
            r#"{"type":"auth","key":"good-key","extra":1}"#,
            "not json",
        ] {
            let mut ws = connect(&h, &fp, false).await.unwrap();
            assert!(is_policy_close(auth_reply(&mut ws, msg).await), "{msg}");
        }
    }

    #[tokio::test]
    async fn a_paired_key_gets_ready() {
        let (h, fp) = host(Arc::new(OneKey)).await;
        let mut ws = connect(&h, &fp, false).await.unwrap();
        let m = auth_reply(&mut ws, r#"{"type":"auth","key":"good-key"}"#).await;
        assert_eq!(m, Some(Message::text(r#"{"type":"ready"}"#)));
    }

    #[tokio::test]
    async fn oversized_first_message_is_refused() {
        let (h, fp) = host(Arc::new(OneKey)).await;
        let mut ws = connect(&h, &fp, false).await.unwrap();
        let big = format!(r#"{{"type":"auth","key":"{}"}}"#, "k".repeat(MAX_MESSAGE));
        let _ = ws.send(Message::text(big)).await;
        assert!(!matches!(ws.next().await, Some(Ok(Message::Text(_)))));
    }

    #[tokio::test]
    async fn browser_origin_and_wrong_certificate_are_refused() {
        let (h, fp) = host(Arc::new(OneKey)).await;
        assert!(
            connect(&h, &fp, true).await.is_err(),
            "Origin header accepted"
        );
        assert!(
            connect(&h, &"0".repeat(64), false).await.is_err(),
            "unpinned cert accepted"
        );
    }

    #[tokio::test]
    async fn stop_closes_the_listener() {
        let (h, fp) = host(Arc::new(OneKey)).await;
        let addr = h.local_addr();
        let mut ws = connect(&h, &fp, false).await.unwrap();
        auth_reply(&mut ws, r#"{"type":"auth","key":"good-key"}"#).await;
        h.stop();
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(TcpStream::connect(addr).await.is_err());
        // The open connection ends too.
        assert!(!matches!(ws.next().await, Some(Ok(Message::Text(_)))));
    }
}
