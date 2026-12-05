//! Thin Tauri layer: typed commands over orkivo-core. No generic shell or filesystem IPC.
use orkivo_core::provider::{self, ProviderStatus};
#[cfg(unix)]
use orkivo_core::pty;
use orkivo_core::pty::PtySession;
use orkivo_core::storage::{NewWorkspace, Store, Workspace};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tauri::ipc::Channel;
use tauri::{Manager, State};

#[derive(Debug, Serialize)]
pub struct IpcError {
    code: &'static str,
    message: String,
}

impl From<orkivo_core::Error> for IpcError {
    fn from(e: orkivo_core::Error) -> Self {
        Self {
            code: e.code(),
            message: e.to_string(),
        }
    }
}

fn invalid(message: &str) -> IpcError {
    IpcError {
        code: "INVALID_INPUT",
        message: message.into(),
    }
}

type R<T> = Result<T, IpcError>;
type Sessions = Arc<Mutex<HashMap<String, PtySession>>>;

// The PTY demo is Unix-only in Phase 00; on Windows these are unused.
#[cfg_attr(not(unix), allow(dead_code))]
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
enum SessionEvent {
    Output { seq: u64, data: Vec<u8> },
    Exit { code: Option<u32> },
}

const MAX_INPUT: usize = 64 * 1024;

/// Fixed harmless demo program for the PTY spike; the UI cannot choose what runs.
#[cfg(unix)]
const DEMO_ARGV: &[&str] = &[
    "sh",
    "-c",
    "echo 'Orkivo PTY demo. Type a line (exit to quit).'; \
     while printf '> ' && read -r l && [ \"$l\" != exit ]; do \
       printf 'echo: %s | size: %s\\n' \"$l\" \"$(stty size)\"; done",
];

#[tauri::command]
async fn list_workspaces(store: State<'_, Store>) -> R<Vec<Workspace>> {
    Ok(store.list_workspaces().await?)
}

#[tauri::command]
async fn create_workspace(store: State<'_, Store>, input: NewWorkspace) -> R<Workspace> {
    Ok(store.create_workspace(input).await?)
}

#[tauri::command]
async fn rename_workspace(store: State<'_, Store>, id: String, name: String) -> R<Workspace> {
    Ok(store.rename_workspace(&id, &name).await?)
}

#[tauri::command]
async fn delete_workspace(store: State<'_, Store>, id: String) -> R<()> {
    Ok(store.delete_workspace(&id).await?)
}

#[tauri::command]
async fn list_providers() -> R<Vec<ProviderStatus>> {
    tauri::async_runtime::spawn_blocking(provider::detect_all)
        .await
        .map_err(|_| invalid("detection task failed"))
}

#[tauri::command]
fn start_demo_session(
    sessions: State<'_, Sessions>,
    rows: u16,
    cols: u16,
    on_event: Channel<SessionEvent>,
) -> R<String> {
    #[cfg(not(unix))]
    {
        let _ = (sessions, rows, cols, on_event);
        Err(invalid("PTY demo is not available on this OS in Phase 00"))
    }
    #[cfg(unix)]
    {
        let (session, reader) = PtySession::spawn(DEMO_ARGV, &std::env::temp_dir(), rows, cols)?;
        let id = next_session_id();
        sessions.lock().unwrap().insert(id.clone(), session);
        let (map, sid) = (sessions.inner().clone(), id.clone());
        std::thread::spawn(move || {
            pty::pump(reader, |seq, data| {
                let _ = on_event.send(SessionEvent::Output {
                    seq,
                    data: data.to_vec(),
                });
            });
            let removed = map.lock().unwrap().remove(&sid);
            let code = removed.and_then(|mut s| s.wait().ok());
            let _ = on_event.send(SessionEvent::Exit { code });
        });
        Ok(id)
    }
}

#[tauri::command]
fn write_session_input(sessions: State<'_, Sessions>, id: String, data: String) -> R<()> {
    if data.len() > MAX_INPUT {
        return Err(invalid("input too large"));
    }
    with_session(&sessions, &id, |s| s.write(data.as_bytes()))
}

#[tauri::command]
fn resize_session(sessions: State<'_, Sessions>, id: String, rows: u16, cols: u16) -> R<()> {
    with_session(&sessions, &id, |s| s.resize(rows, cols))
}

#[tauri::command]
fn stop_session(sessions: State<'_, Sessions>, id: String) -> R<()> {
    with_session(&sessions, &id, PtySession::cancel)
}

fn with_session(
    sessions: &Sessions,
    id: &str,
    f: impl FnOnce(&mut PtySession) -> orkivo_core::Result<()>,
) -> R<()> {
    let mut map = sessions.lock().unwrap();
    let s = map.get_mut(id).ok_or(orkivo_core::Error::NotFound)?;
    Ok(f(s)?)
}

#[cfg(unix)]
fn next_session_id() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(1);
    format!("session-{}", NEXT.fetch_add(1, Ordering::Relaxed))
}

fn with_commands<Rt: tauri::Runtime>(builder: tauri::Builder<Rt>) -> tauri::Builder<Rt> {
    builder.invoke_handler(tauri::generate_handler![
        list_workspaces,
        create_workspace,
        rename_workspace,
        delete_workspace,
        list_providers,
        start_demo_session,
        write_session_input,
        resize_session,
        stop_session
    ])
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let sessions: Sessions = Arc::default();
    with_commands(tauri::Builder::default())
        .manage(sessions.clone())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let store = tauri::async_runtime::block_on(Store::open(&dir.join("orkivo.db")))?;
            app.manage(store);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to build Orkivo")
        .run(move |_, event| {
            // MVP policy: stop all sessions on exit (confirmation dialog is Phase 02).
            if let tauri::RunEvent::Exit = event {
                for s in sessions.lock().unwrap().values_mut() {
                    let _ = s.cancel();
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::ipc::{CallbackFn, InvokeBody};
    use tauri::test::{INVOKE_KEY, get_ipc_response, mock_builder, mock_context, noop_assets};
    use tauri::webview::InvokeRequest;

    fn invoke(
        wv: &tauri::WebviewWindow<tauri::test::MockRuntime>,
        cmd: &str,
        body: serde_json::Value,
    ) -> Result<serde_json::Value, serde_json::Value> {
        get_ipc_response(
            wv,
            InvokeRequest {
                cmd: cmd.into(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                // Windows serves the app from http://tauri.localhost; elsewhere tauri://localhost.
                url: if cfg!(windows) {
                    "http://tauri.localhost"
                } else {
                    "tauri://localhost"
                }
                .parse()
                .unwrap(),
                body: InvokeBody::Json(body),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.to_string(),
            },
        )
        .map(|b| b.deserialize().unwrap())
    }

    #[test]
    fn typed_ipc_request_result_and_error_contract() {
        let tmp = tempfile::tempdir().unwrap();
        let store = tauri::async_runtime::block_on(Store::open(&tmp.path().join("t.db"))).unwrap();
        let app = with_commands(mock_builder())
            .manage(store)
            .manage(Sessions::default())
            .build(mock_context(noop_assets()))
            .unwrap();
        let wv = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();

        let root = tmp.path().to_string_lossy();
        let ws = invoke(
            &wv,
            "create_workspace",
            serde_json::json!({"input": {"name": "Demo", "rootPath": root, "category": null}}),
        )
        .unwrap();
        assert_eq!(ws["name"], "Demo");
        assert!(ws["createdAt"].is_string());

        let list = invoke(&wv, "list_workspaces", serde_json::json!({})).unwrap();
        assert_eq!(list.as_array().unwrap().len(), 1);

        let err = invoke(
            &wv,
            "create_workspace",
            serde_json::json!({"input": {"name": "x", "rootPath": "rel", "category": null}}),
        )
        .unwrap_err();
        assert_eq!(err["code"], "INVALID_INPUT");

        let err = invoke(&wv, "stop_session", serde_json::json!({"id": "nope"})).unwrap_err();
        assert_eq!(err["code"], "NOT_FOUND");

        let providers = invoke(&wv, "list_providers", serde_json::json!({})).unwrap();
        assert_eq!(providers.as_array().unwrap().len(), 2);
    }
}
