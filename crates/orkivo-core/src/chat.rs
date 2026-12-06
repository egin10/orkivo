//! Structured chat: conversations, messages and approved document attachments, and one
//! streamed turn against the Anthropic Messages API.
//!
//! Attachments are references. The user approves a file's exact content (by SHA-256); every
//! request re-reads it and refuses to send if the content changed or the file is gone.
use crate::anthropic::{self, Client};
use crate::storage::Store;
use crate::{Error, Result};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex};
use tokio_util::sync::CancellationToken;

pub const MAX_ATTACHMENT: u64 = 1024 * 1024;
const MAX_TEXT: usize = 32 * 1024;
const MAX_TOKENS: u32 = 64_000;
const EFFORT: &str = "medium";
const TITLE_CHARS: usize = 60;

#[derive(Debug, Clone, PartialEq, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Conversation {
    pub id: String,
    pub workspace_id: String,
    pub provider: String,
    pub model: String,
    pub title: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Attachment {
    pub id: String,
    pub message_id: String,
    pub path: String,
    pub name: String,
    pub sha256: String,
    pub size: i64,
    pub approved_at: String,
    /// `ok`, `changed` or `missing`, computed when the conversation is loaded.
    #[sqlx(skip)]
    pub status: &'static str,
}

#[derive(Debug, Clone, PartialEq, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub id: String,
    pub conversation_id: String,
    pub seq: i64,
    pub role: String,
    pub text: String,
    pub state: String,
    pub stop_reason: Option<String>,
    pub error: Option<String>,
    pub served_model: Option<String>,
    pub input_tokens: Option<i64>,
    pub output_tokens: Option<i64>,
    pub created_at: String,
    #[sqlx(skip)]
    pub attachments: Vec<Attachment>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationDetail {
    pub conversation: Conversation,
    pub messages: Vec<ChatMessage>,
}

/// What the user sees before approving: the exact text that will be sent.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentPreview {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub sha256: String,
    pub content: String,
}

/// One user turn as sent by the UI.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewTurn {
    pub conversation_id: String,
    pub text: String,
    pub attachment: Option<ApprovedAttachment>,
}

/// The UI's approval: the file plus the hash of the content that was shown.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApprovedAttachment {
    pub path: String,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    tag = "kind"
)]
pub enum TurnEvent {
    Started {
        user: Box<ChatMessage>,
        assistant: Box<ChatMessage>,
    },
    Text {
        text: String,
    },
    Done {
        message: Box<ChatMessage>,
    },
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Reads a UTF-8 text file of at most [`MAX_ATTACHMENT`] bytes.
pub fn preview_attachment(path: &str) -> Result<AttachmentPreview> {
    let p = Path::new(path);
    if !p.is_absolute() {
        return Err(Error::InvalidInput(
            "attachment path must be absolute".into(),
        ));
    }
    let canon = p
        .canonicalize()
        .map_err(|_| Error::InvalidInput("attachment does not exist".into()))?;
    let meta = std::fs::metadata(&canon)?;
    if !meta.is_file() {
        return Err(Error::InvalidInput("attachment is not a file".into()));
    }
    if meta.len() > MAX_ATTACHMENT {
        return Err(Error::InvalidInput(
            "attachment is larger than 1 MiB".into(),
        ));
    }
    let bytes = std::fs::read(&canon)?;
    if bytes.len() as u64 > MAX_ATTACHMENT {
        return Err(Error::InvalidInput(
            "attachment is larger than 1 MiB".into(),
        ));
    }
    let sha256 = hex(&Sha256::digest(&bytes));
    let content = String::from_utf8(bytes)
        .map_err(|_| Error::InvalidInput("only UTF-8 text files can be attached".into()))?;
    Ok(AttachmentPreview {
        name: canon
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default(),
        path: canon.to_string_lossy().into_owned(),
        size: content.len() as u64,
        sha256,
        content,
    })
}

/// Re-reads an approved file; any difference from the approved hash blocks the send.
fn read_approved(path: &str, sha256: &str, name: &str) -> Result<String> {
    match preview_attachment(path) {
        Ok(p) if p.sha256 == sha256 => Ok(p.content),
        _ => Err(Error::AttachmentChanged(format!(
            "“{name}” changed or is missing since it was approved; review and approve it again"
        ))),
    }
}

fn status_of(a: &Attachment) -> &'static str {
    match preview_attachment(&a.path) {
        Ok(p) if p.sha256 == a.sha256 => "ok",
        Ok(_) => "changed",
        Err(_) => "missing",
    }
}

impl Store {
    pub async fn create_conversation(&self, workspace_id: &str) -> Result<Conversation> {
        self.get_workspace(workspace_id).await?;
        Ok(sqlx::query_as(
            "INSERT INTO conversations (id, workspace_id, provider, model, title)
             VALUES (?, ?, 'anthropicApi', ?, 'New conversation') RETURNING *",
        )
        .bind(uuid::Uuid::new_v4().to_string())
        .bind(workspace_id)
        .bind(anthropic::MODEL)
        .fetch_one(&self.pool)
        .await?)
    }

    pub async fn list_conversations(&self, workspace_id: &str) -> Result<Vec<Conversation>> {
        Ok(sqlx::query_as(
            "SELECT * FROM conversations WHERE workspace_id = ? ORDER BY updated_at DESC",
        )
        .bind(workspace_id)
        .fetch_all(&self.pool)
        .await?)
    }

    /// History stays readable when attachments changed or disappeared.
    pub async fn get_conversation(&self, id: &str) -> Result<ConversationDetail> {
        let conversation: Conversation = sqlx::query_as("SELECT * FROM conversations WHERE id = ?")
            .bind(id)
            .fetch_one(&self.pool)
            .await?;
        let mut messages: Vec<ChatMessage> =
            sqlx::query_as("SELECT * FROM chat_messages WHERE conversation_id = ? ORDER BY seq")
                .bind(id)
                .fetch_all(&self.pool)
                .await?;
        let attachments: Vec<Attachment> = sqlx::query_as(
            "SELECT a.* FROM chat_attachments a JOIN chat_messages m ON m.id = a.message_id
             WHERE m.conversation_id = ?",
        )
        .bind(id)
        .fetch_all(&self.pool)
        .await?;
        for mut a in attachments {
            a.status = status_of(&a);
            if let Some(m) = messages.iter_mut().find(|m| m.id == a.message_id) {
                m.attachments.push(a);
            }
        }
        Ok(ConversationDetail {
            conversation,
            messages,
        })
    }

    /// Records a new approval of an existing attachment's current content.
    pub async fn reapprove_attachment(&self, id: &str, sha256: &str) -> Result<()> {
        let a: Attachment = sqlx::query_as("SELECT * FROM chat_attachments WHERE id = ?")
            .bind(id)
            .fetch_one(&self.pool)
            .await?;
        let p = preview_attachment(&a.path)?;
        if p.sha256 != sha256 {
            return Err(Error::AttachmentChanged(
                "the file changed again after the preview; review it again".into(),
            ));
        }
        sqlx::query(
            "UPDATE chat_attachments SET sha256 = ?, size = ?,
               approved_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?",
        )
        .bind(&p.sha256)
        .bind(p.size as i64)
        .bind(id)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Startup reconciliation: a reply still streaming belongs to a previous process.
    pub async fn reconcile_interrupted_turns(&self) -> Result<u64> {
        Ok(
            sqlx::query("UPDATE chat_messages SET state = 'INTERRUPTED' WHERE state = 'STREAMING'")
                .execute(&self.pool)
                .await?
                .rows_affected(),
        )
    }

    async fn get_message(&self, id: &str) -> Result<ChatMessage> {
        Ok(sqlx::query_as("SELECT * FROM chat_messages WHERE id = ?")
            .bind(id)
            .fetch_one(&self.pool)
            .await?)
    }
}

/// Builds the request: history as text (no thinking blocks are replayed), documents re-read
/// and verified, consecutive same-role turns merged.
fn build_messages(history: &[ChatMessage], new_user: Vec<Value>) -> Result<Vec<Value>> {
    let mut out: Vec<Value> = Vec::new();
    let mut push = |role: &str, mut content: Vec<Value>| match out.last_mut() {
        Some(last) if last["role"] == role => {
            last["content"].as_array_mut().unwrap().append(&mut content)
        }
        _ => out.push(json!({"role": role, "content": content})),
    };
    for m in history {
        let mut content = Vec::new();
        if m.role == "user" {
            for a in &m.attachments {
                content.push(document(
                    &a.name,
                    read_approved(&a.path, &a.sha256, &a.name)?,
                ));
            }
        } else if !matches!(m.state.as_str(), "COMPLETE" | "CANCELLED") {
            continue;
        }
        if !m.text.is_empty() {
            content.push(json!({"type": "text", "text": m.text}));
        }
        if !content.is_empty() {
            push(&m.role, content);
        }
    }
    push("user", new_user);
    Ok(out)
}

fn document(name: &str, data: String) -> Value {
    let title: String = name.chars().take(200).collect();
    json!({
        "type": "document",
        "source": {"type": "text", "media_type": "text/plain", "data": data},
        "title": title,
    })
}

fn request_body(model: &str, messages: Vec<Value>) -> Value {
    json!({
        "model": model,
        "max_tokens": MAX_TOKENS,
        "stream": true,
        "output_config": {"effort": EFFORT},
        "fallbacks": "default",
        "messages": messages,
    })
}

/// One running turn per conversation; dropping the guard releases the slot.
#[derive(Default, Clone)]
pub struct Turns(Arc<Mutex<HashMap<String, CancellationToken>>>);

pub struct TurnGuard {
    turns: Turns,
    id: String,
    pub cancel: CancellationToken,
}

impl Drop for TurnGuard {
    fn drop(&mut self) {
        self.turns.0.lock().unwrap().remove(&self.id);
    }
}

impl Turns {
    pub fn begin(&self, conversation_id: &str) -> Result<TurnGuard> {
        let mut map = self.0.lock().unwrap();
        if map.contains_key(conversation_id) {
            return Err(Error::Busy);
        }
        let cancel = CancellationToken::new();
        map.insert(conversation_id.to_owned(), cancel.clone());
        Ok(TurnGuard {
            turns: self.clone(),
            id: conversation_id.to_owned(),
            cancel,
        })
    }

    pub fn cancel(&self, conversation_id: &str) -> Result<()> {
        self.0
            .lock()
            .unwrap()
            .get(conversation_id)
            .map(CancellationToken::cancel)
            .ok_or(Error::NotRunning)
    }

    pub fn cancel_all(&self) {
        self.0
            .lock()
            .unwrap()
            .values()
            .for_each(CancellationToken::cancel);
    }
}

/// Runs one turn: validates and persists the user message, streams the reply, and stores
/// the final state. Failures after the request starts are stored on the assistant message.
pub async fn run_turn(
    store: &Store,
    client: &Client,
    key: &str,
    turn: NewTurn,
    cancel: &CancellationToken,
    emit: impl Fn(TurnEvent),
) -> Result<ChatMessage> {
    let NewTurn {
        conversation_id,
        text,
        attachment,
    } = turn;
    let (conversation_id, text) = (conversation_id.as_str(), text.trim());
    if text.chars().count() > MAX_TEXT || text.chars().any(|c| c.is_control() && !c.is_whitespace())
    {
        return Err(Error::InvalidInput(format!(
            "message must be at most {MAX_TEXT} characters"
        )));
    }
    if text.is_empty() && attachment.is_none() {
        return Err(Error::InvalidInput("message is empty".into()));
    }
    let detail = store.get_conversation(conversation_id).await?;

    let mut new_user = Vec::new();
    let mut approved = None;
    if let Some(a) = attachment {
        let p = preview_attachment(&a.path)?;
        let content = read_approved(&p.path, &a.sha256, &p.name)?;
        new_user.push(document(&p.name, content));
        approved = Some(p);
    }
    if !text.is_empty() {
        new_user.push(json!({"type": "text", "text": text}));
    }
    let body = request_body(
        &detail.conversation.model,
        build_messages(&detail.messages, new_user)?,
    );

    // Persist the user turn and an empty STREAMING reply in one transaction.
    let seq = detail.messages.last().map_or(0, |m| m.seq + 1);
    let (user_id, asst_id) = (
        uuid::Uuid::new_v4().to_string(),
        uuid::Uuid::new_v4().to_string(),
    );
    let mut tx = store.pool.begin().await?;
    for (id, s, role, t, state) in [
        (&user_id, seq, "user", text, "COMPLETE"),
        (&asst_id, seq + 1, "assistant", "", "STREAMING"),
    ] {
        sqlx::query(
            "INSERT INTO chat_messages (id, conversation_id, seq, role, text, state)
             VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(id)
        .bind(conversation_id)
        .bind(s)
        .bind(role)
        .bind(t)
        .bind(state)
        .execute(&mut *tx)
        .await?;
    }
    if let Some(p) = &approved {
        sqlx::query(
            "INSERT INTO chat_attachments (id, message_id, path, name, sha256, size)
             VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(uuid::Uuid::new_v4().to_string())
        .bind(&user_id)
        .bind(&p.path)
        .bind(&p.name)
        .bind(&p.sha256)
        .bind(p.size as i64)
        .execute(&mut *tx)
        .await?;
    }
    let title_src = if text.is_empty() {
        approved.as_ref().map_or("", |p| p.name.as_str())
    } else {
        text
    };
    let title: String = title_src
        .lines()
        .next()
        .unwrap_or("")
        .chars()
        .take(TITLE_CHARS)
        .collect();
    sqlx::query(
        "UPDATE conversations SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
           title = CASE WHEN ? THEN ? ELSE title END WHERE id = ?",
    )
    .bind(detail.messages.is_empty() && !title.is_empty())
    .bind(&title)
    .bind(conversation_id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    let mut user = store.get_message(&user_id).await?;
    if let Some(a) = store
        .get_conversation(conversation_id)
        .await?
        .messages
        .into_iter()
        .find(|m| m.id == user_id)
    {
        user.attachments = a.attachments;
    }
    emit(TurnEvent::Started {
        user: Box::new(user),
        assistant: Box::new(store.get_message(&asst_id).await?),
    });

    // shortcut: partial text is persisted only when the turn ends, so a crash leaves an empty
    // INTERRUPTED reply; checkpoint it periodically if long replies make that costly.
    let mut reply = String::new();
    let result = client
        .stream(key, &body, cancel, |t| {
            reply.push_str(t);
            emit(TurnEvent::Text { text: t.to_owned() });
        })
        .await;

    let (state, error, out) = match result {
        Ok(o) if o.cancelled => ("CANCELLED", None, o),
        Ok(o) if o.stop_reason.as_deref() == Some("refusal") => {
            // Partial output before a refusal is incomplete and is discarded (provider docs).
            reply.clear();
            let why = o
                .refusal_category
                .as_deref()
                .map(|c| format!(" (category: {c})"))
                .unwrap_or_default();
            (
                "REFUSED",
                Some(format!("The provider declined this request{why}.")),
                o,
            )
        }
        Ok(o) => ("COMPLETE", None, o),
        Err(e) => ("FAILED", Some(e.to_string()), Default::default()),
    };
    sqlx::query(
        "UPDATE chat_messages SET text = ?, state = ?, stop_reason = ?, error = ?, served_model = ?,
           input_tokens = ?, output_tokens = ? WHERE id = ?",
    )
    .bind(&reply)
    .bind(state)
    .bind(&out.stop_reason)
    .bind(&error)
    .bind(&out.served_model)
    .bind(out.input_tokens)
    .bind(out.output_tokens)
    .bind(&asst_id)
    .execute(&store.pool)
    .await?;
    let message = store.get_message(&asst_id).await?;
    emit(TurnEvent::Done {
        message: Box::new(message.clone()),
    });
    Ok(message)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::anthropic::tests::{HAPPY, fake_server, sse};
    use crate::storage::NewWorkspace;

    async fn setup(tmp: &tempfile::TempDir) -> (Store, Conversation) {
        let store = Store::open(&tmp.path().join("t.db")).await.unwrap();
        let ws = store
            .create_workspace(NewWorkspace {
                name: "W".into(),
                root_path: None,
                category: None,
            })
            .await
            .unwrap();
        let c = store.create_conversation(&ws.id).await.unwrap();
        (store, c)
    }

    fn body_of(req: &str) -> Value {
        serde_json::from_str(&req[req.find("\r\n\r\n").unwrap() + 4..]).unwrap()
    }

    #[test]
    fn preview_validates_size_utf8_and_path() {
        let tmp = tempfile::tempdir().unwrap();
        let f = tmp.path().join("notes.md");
        std::fs::write(&f, "# Hi ✓\n").unwrap();
        let p = preview_attachment(f.to_str().unwrap()).unwrap();
        assert_eq!(
            (p.name.as_str(), p.content.as_str(), p.size),
            ("notes.md", "# Hi ✓\n", 9)
        );
        assert_eq!(p.sha256.len(), 64);
        assert!(preview_attachment("rel.txt").is_err());
        assert!(preview_attachment(tmp.path().to_str().unwrap()).is_err());
        std::fs::write(&f, [0xff, 0xfe]).unwrap();
        assert!(preview_attachment(f.to_str().unwrap()).is_err());
        std::fs::write(&f, vec![b'a'; MAX_ATTACHMENT as usize + 1]).unwrap();
        assert!(preview_attachment(f.to_str().unwrap()).is_err());
    }

    #[tokio::test]
    async fn turn_streams_persists_and_replays_history_with_verified_document() {
        let tmp = tempfile::tempdir().unwrap();
        let (store, c) = setup(&tmp).await;
        let doc = tmp.path().join("brief.txt");
        std::fs::write(&doc, "Budget is 10.").unwrap();
        let p = preview_attachment(doc.to_str().unwrap()).unwrap();

        let (url, h) = fake_server("200 OK", sse(HAPPY), false).await;
        let client = Client::new(&url).unwrap();
        let events = Mutex::new(Vec::new());
        let msg = run_turn(
            &store,
            &client,
            "k",
            NewTurn {
                conversation_id: c.id.clone(),
                text: "Summarize".into(),
                attachment: Some(ApprovedAttachment {
                    path: p.path.clone(),
                    sha256: p.sha256.clone(),
                }),
            },
            &CancellationToken::new(),
            |e| events.lock().unwrap().push(e),
        )
        .await
        .unwrap();
        assert_eq!(
            (msg.state.as_str(), msg.text.as_str()),
            ("COMPLETE", "Hello ✓")
        );
        assert_eq!(msg.output_tokens, Some(5));
        let ev = events.into_inner().unwrap();
        assert!(matches!(ev.first(), Some(TurnEvent::Started { .. })));
        assert!(matches!(ev.last(), Some(TurnEvent::Done { .. })));
        let body = body_of(&h.await.unwrap());
        assert_eq!(body["model"], "claude-opus-5-5");
        assert_eq!(body["stream"], true);
        assert_eq!(body["fallbacks"], "default");
        assert_eq!(body["output_config"]["effort"], "medium");
        assert_eq!(
            body["messages"][0]["content"][0]["source"]["data"],
            "Budget is 10."
        );
        assert_eq!(body["messages"][0]["content"][1]["text"], "Summarize");

        // Reopen: history, title and attachment status survive.
        let d = store.get_conversation(&c.id).await.unwrap();
        assert_eq!(d.conversation.title, "Summarize");
        assert_eq!(d.messages.len(), 2);
        assert_eq!(d.messages[0].attachments[0].status, "ok");

        // Follow-up replays the document and the reply as text.
        let (url, h) = fake_server("200 OK", sse(HAPPY), false).await;
        run_turn(
            &store,
            &Client::new(&url).unwrap(),
            "k",
            NewTurn {
                conversation_id: c.id.clone(),
                text: "More".into(),
                attachment: None,
            },
            &CancellationToken::new(),
            |_| {},
        )
        .await
        .unwrap();
        let body = body_of(&h.await.unwrap());
        let roles: Vec<_> = body["messages"]
            .as_array()
            .unwrap()
            .iter()
            .map(|m| m["role"].as_str().unwrap())
            .collect();
        assert_eq!(roles, ["user", "assistant", "user"]);

        // A changed file blocks the next send, keeps history readable, and can be re-approved.
        std::fs::write(&doc, "Budget is 99.").unwrap();
        let e = run_turn(
            &store,
            &client,
            "k",
            NewTurn {
                conversation_id: c.id.clone(),
                text: "Again".into(),
                attachment: None,
            },
            &CancellationToken::new(),
            |_| {},
        )
        .await
        .unwrap_err();
        assert_eq!(e.code(), "ATTACHMENT_CHANGED");
        let d = store.get_conversation(&c.id).await.unwrap();
        assert_eq!(d.messages.len(), 4, "a blocked send stores nothing");
        let a = &d.messages[0].attachments[0];
        assert_eq!(a.status, "changed");
        let fresh = preview_attachment(&a.path).unwrap();
        assert!(store.reapprove_attachment(&a.id, &p.sha256).await.is_err());
        store
            .reapprove_attachment(&a.id, &fresh.sha256)
            .await
            .unwrap();
        std::fs::remove_file(&doc).unwrap();
        let d = store.get_conversation(&c.id).await.unwrap();
        assert_eq!(d.messages[0].attachments[0].status, "missing");
        assert_eq!(d.messages[1].text, "Hello ✓");
    }

    #[tokio::test]
    async fn approval_must_match_current_content() {
        let tmp = tempfile::tempdir().unwrap();
        let (store, c) = setup(&tmp).await;
        let doc = tmp.path().join("a.txt");
        std::fs::write(&doc, "v1").unwrap();
        let p = preview_attachment(doc.to_str().unwrap()).unwrap();
        std::fs::write(&doc, "v2").unwrap();
        let client = Client::new("http://127.0.0.1:9").unwrap();
        let e = run_turn(
            &store,
            &client,
            "k",
            NewTurn {
                conversation_id: c.id.clone(),
                text: "x".into(),
                attachment: Some(ApprovedAttachment {
                    path: p.path,
                    sha256: p.sha256,
                }),
            },
            &CancellationToken::new(),
            |_| {},
        )
        .await
        .unwrap_err();
        assert_eq!(e.code(), "ATTACHMENT_CHANGED");
        assert!(
            store
                .get_conversation(&c.id)
                .await
                .unwrap()
                .messages
                .is_empty()
        );
    }

    #[tokio::test]
    async fn cancel_failure_and_crash_states_are_stored() {
        let tmp = tempfile::tempdir().unwrap();
        let (store, c) = setup(&tmp).await;

        let (url, _h) = fake_server("200 OK", sse(&HAPPY[..4]), true).await;
        let cancel = CancellationToken::new();
        let c2 = cancel.clone();
        let m = run_turn(
            &store,
            &Client::new(&url).unwrap(),
            "k",
            NewTurn {
                conversation_id: c.id.clone(),
                text: "hi".into(),
                attachment: None,
            },
            &cancel,
            move |e| {
                if matches!(e, TurnEvent::Text { .. }) {
                    c2.cancel();
                }
            },
        )
        .await
        .unwrap();
        assert_eq!((m.state.as_str(), m.text.as_str()), ("CANCELLED", "Hel"));

        let body = r#"{"type":"error","error":{"type":"rate_limit_error","message":"slow down"}}"#;
        let (url, _h) = fake_server("429 Too Many Requests", body.into(), false).await;
        let m = run_turn(
            &store,
            &Client::new(&url).unwrap(),
            "k",
            NewTurn {
                conversation_id: c.id.clone(),
                text: "hi".into(),
                attachment: None,
            },
            &CancellationToken::new(),
            |_| {},
        )
        .await
        .unwrap();
        assert_eq!(m.state, "FAILED");
        assert!(m.error.unwrap().contains("429 rate_limit_error"));

        sqlx::query("UPDATE chat_messages SET state = 'STREAMING' WHERE id = ?")
            .bind(&m.id)
            .execute(&store.pool)
            .await
            .unwrap();
        assert_eq!(store.reconcile_interrupted_turns().await.unwrap(), 1);
        let d = store.get_conversation(&c.id).await.unwrap();
        assert_eq!(d.messages.last().unwrap().state, "INTERRUPTED");
    }

    #[test]
    fn one_turn_per_conversation() {
        let t = Turns::default();
        let g = t.begin("c").unwrap();
        assert_eq!(t.begin("c").err().unwrap().code(), "BUSY");
        t.cancel("c").unwrap();
        assert!(g.cancel.is_cancelled());
        drop(g);
        assert_eq!(t.cancel("c").unwrap_err().code(), "NOT_RUNNING");
        t.begin("c").unwrap();
    }
}
