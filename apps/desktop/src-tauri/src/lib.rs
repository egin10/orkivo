//! Thin Tauri layer: typed commands over orkivo-core. No generic shell, argv or filesystem IPC:
//! sessions launch only a confirmed provider executable in a stored workspace folder.
mod updates;

use orkivo_core::accounts::{self, Account};
use orkivo_core::anthropic;
use orkivo_core::chat::{
    self, AttachmentPreview, ChatMessage, Conversation, ConversationDetail, NewTurn, PROFILES,
    Profile, TurnEvent, Turns,
};
use orkivo_core::dbhub;
use orkivo_core::host::{self, Host, HostIdentity, PairingCode, RemoteEvent, RemoteSession};
use orkivo_core::inventory;
use orkivo_core::library::{LibraryItem, LibraryKind};
use orkivo_core::provider::{self, ProviderKind, ProviderStatus, verify_executable};
use orkivo_core::secrets::{HOST_IDENTITY, OsKeyring, OsSecret, SecretStore};
use orkivo_core::session::{Limits, SessionEvent, Sink, Supervisor};
use orkivo_core::storage::{
    AuditEntry, ConnectionProfile, HostDevice, NewWorkspace, RemoteHost, SessionRecord, Store,
    Workspace,
};
use orkivo_core::usage;
use orkivo_core::workspace_inspector::{self, Change, DirectoryListing};
use serde::Serialize;
use std::sync::Arc;
use std::time::Duration;
use tauri::ipc::{Channel, InvokeResponseBody, Response};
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

type R<T> = Result<T, IpcError>;
type Sup = Arc<Supervisor>;
type Secrets = Arc<dyn SecretStore>;
type Api = Arc<anthropic::Client>;
/// The Host's TLS identity in the OS credential store (ADR 0009).
struct HostSecrets(Arc<dyn SecretStore>);
/// The running Host, if the user turned it on. Off at every app start.
type HostSlot = tauri::async_runtime::Mutex<Option<Host>>;
/// The one remote session this window is watching (client side).
type RemoteWatch = std::sync::Mutex<
    Option<(
        tauri::async_runtime::JoinHandle<()>,
        host::RemoteControl,
        String,
    )>,
>;

fn remote_key(host_id: &str) -> Secrets {
    Arc::new(OsSecret(format!("remote-host-{host_id}")))
}

fn parse_addr(address: &str) -> orkivo_core::Result<std::net::SocketAddr> {
    address.trim().parse().map_err(|_| {
        orkivo_core::Error::InvalidInput("enter an address and port, like 100.64.0.1:47300".into())
    })
}

/// Output is sent as a raw frame `[seq: u64 LE][bytes]` (ArrayBuffer in JS, no JSON number
/// arrays); state and exit events are JSON.
#[derive(Serialize)]
#[serde(
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    tag = "kind"
)]
enum JsonEvent {
    State {
        state: &'static str,
    },
    Exit {
        state: &'static str,
        exit_code: Option<i64>,
        signal: Option<String>,
    },
}

fn channel_sink(ch: Channel<InvokeResponseBody>) -> Sink {
    Arc::new(move |ev| {
        let body = match ev {
            SessionEvent::Output { seq, data } => {
                let mut frame = seq.to_le_bytes().to_vec();
                frame.extend_from_slice(&data);
                InvokeResponseBody::Raw(frame)
            }
            SessionEvent::State { state } => json(JsonEvent::State {
                state: state.as_str(),
            }),
            SessionEvent::Exit {
                state,
                exit_code,
                signal,
            } => json(JsonEvent::Exit {
                state: state.as_str(),
                exit_code,
                signal,
            }),
        };
        // A closed webview is not an error for the session; it can re-attach.
        let _ = ch.send(body);
    })
}

fn json(ev: impl Serialize) -> InvokeResponseBody {
    InvokeResponseBody::Json(serde_json::to_string(&ev).unwrap_or_default())
}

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
async fn list_accounts(store: State<'_, Store>) -> R<Vec<Account>> {
    Ok(store.list_accounts().await?)
}

/// Without `config_dir`, creates a new empty folder `<app data>/<claude|codex>-accounts/<name>`;
/// the provider CLI fills it on first login. An existing folder (e.g. an older setup) can be reused.
#[tauri::command]
async fn add_account<Rt: tauri::Runtime>(
    app: tauri::AppHandle<Rt>,
    store: State<'_, Store>,
    provider: ProviderKind,
    name: String,
    config_dir: Option<String>,
) -> R<Account> {
    let dir = match config_dir.filter(|d| !d.trim().is_empty()) {
        Some(d) => d,
        None => {
            let dir = app
                .path()
                .app_data_dir()
                .map_err(|e| orkivo_core::Error::Io(e.to_string()))?
                .join(format!("{}-accounts", provider.executable()))
                .join(accounts::check_name(&name)?);
            std::fs::create_dir_all(&dir).map_err(orkivo_core::Error::from)?;
            dir.to_string_lossy().into_owned()
        }
    };
    Ok(store.add_account(provider, &name, &dir).await?)
}

/// Home folder of an Orkivo account of `provider`; `None` = the provider's own default login.
async fn account_home(
    store: &Store,
    provider: ProviderKind,
    account_id: Option<String>,
) -> R<Option<String>> {
    let Some(id) = account_id else {
        return Ok(None);
    };
    let a = store
        .list_accounts()
        .await?
        .into_iter()
        .find(|a| a.id == id && a.provider_kind == provider.as_str())
        .ok_or(orkivo_core::Error::NotFound)?;
    Ok(Some(a.config_dir))
}

/// HTML preview: pages and their linked files are served from a workspace folder over the
/// `orkivo-preview` scheme. Each preview gets a random token mapped to its root; the handler serves
/// only files inside that root, in a sandboxed iframe with its own origin, so a page can load its
/// CSS, images and scripts but cannot reach Orkivo or its IPC.
const PREVIEW_SCHEME: &str = "orkivo-preview";
const PREVIEW_MAX: u64 = 20 * 1024 * 1024;

#[derive(Default)]
struct PreviewRoots(std::sync::Mutex<std::collections::HashMap<String, String>>);

fn preview_base() -> String {
    if cfg!(windows) {
        format!("http://{PREVIEW_SCHEME}.localhost")
    } else {
        format!("{PREVIEW_SCHEME}://localhost")
    }
}

/// Files the in-app preview serves: web pages (with their folder's assets), images and PDFs.
fn previewable(path: &str) -> bool {
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    matches!(
        ext.as_str(),
        "html"
            | "htm"
            | "png"
            | "jpg"
            | "jpeg"
            | "gif"
            | "webp"
            | "avif"
            | "svg"
            | "bmp"
            | "ico"
            | "pdf"
    )
}

/// Returns the URL that previews `path` (a page, image or PDF) from its workspace folder.
#[tauri::command]
async fn open_file_preview(
    store: State<'_, Store>,
    sup: State<'_, Sup>,
    roots: State<'_, PreviewRoots>,
    workspace_id: String,
    session_id: Option<String>,
    path: String,
) -> R<String> {
    if !previewable(&path) {
        return Err(
            orkivo_core::Error::InvalidInput("This file type has no preview.".into()).into(),
        );
    }
    let root = inspect_root(&store, &sup, &workspace_id, session_id.as_deref()).await?;
    workspace_inspector::read_asset(&root, &path, PREVIEW_MAX)?;
    let token = uuid::Uuid::new_v4().simple().to_string();
    let mut map = roots.0.lock().unwrap();
    // Bounded: old previews stop resolving once many newer ones exist.
    if map.len() >= 64 {
        map.clear();
    }
    map.insert(token.clone(), root);
    let encoded: Vec<String> = path.split('/').map(percent_encode).collect();
    Ok(format!("{}/{token}/{}", preview_base(), encoded.join("/")))
}

/// Files Orkivo hands to the user's own apps instead of previewing: web pages, office documents,
/// audio and video. An allowlist, so scripts and executables in a workspace are never launched.
fn opens_externally(lower: &str) -> bool {
    let ext = lower.rsplit('.').next().unwrap_or("");
    matches!(
        ext,
        "html"
            | "htm"
            | "pdf"
            | "doc"
            | "docx"
            | "dot"
            | "dotx"
            | "rtf"
            | "odt"
            | "ott"
            | "pages"
            | "xls"
            | "xlsx"
            | "xlsm"
            | "ods"
            | "csv"
            | "tsv"
            | "numbers"
            | "ppt"
            | "pptx"
            | "pps"
            | "ppsx"
            | "odp"
            | "key"
            | "odg"
            | "vsdx"
            | "epub"
            | "mp3"
            | "wav"
            | "ogg"
            | "oga"
            | "opus"
            | "flac"
            | "m4a"
            | "aac"
            | "wma"
            | "mp4"
            | "m4v"
            | "webm"
            | "mov"
            | "mkv"
            | "avi"
            | "wmv"
    )
}

/// Opens a workspace file with the OS default app, or shows it in the file manager (`reveal`),
/// where the user can pick another app with "Open with".
#[tauri::command]
async fn open_externally<Rt: tauri::Runtime>(
    app: tauri::AppHandle<Rt>,
    store: State<'_, Store>,
    sup: State<'_, Sup>,
    workspace_id: String,
    session_id: Option<String>,
    path: String,
    reveal: bool,
) -> R<()> {
    use tauri_plugin_opener::OpenerExt;
    if !opens_externally(&path.to_ascii_lowercase()) {
        return Err(orkivo_core::Error::InvalidInput(
            "Orkivo does not open this file type in other apps.".into(),
        )
        .into());
    }
    let root = inspect_root(&store, &sup, &workspace_id, session_id.as_deref()).await?;
    let file = workspace_inspector::resolve_file(&root, &path)?;
    let result = if reveal {
        app.opener().reveal_item_in_dir(&file)
    } else {
        app.opener().open_path(file.to_string_lossy(), None::<&str>)
    };
    result.map_err(|e| orkivo_core::Error::Io(e.to_string()))?;
    Ok(())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ZipListing {
    entries: Vec<workspace_inspector::ZipEntry>,
    total: usize,
}

/// Compressed files the Files drawer can list. Keep in sync with `ARCHIVE` in WorkspaceDrawers.tsx.
fn is_archive(lower: &str) -> bool {
    [
        ".zip", ".tar", ".tar.gz", ".tgz", ".7z", ".rar", ".gz", ".bz2", ".tbz", ".tbz2", ".xz",
        ".txz", ".zst", ".tzst", ".lz", ".lzma", ".z", ".cab", ".iso", ".arj", ".lzh", ".cpio",
        ".rpm", ".deb", ".wim", ".jar", ".war", ".apk",
    ]
    .iter()
    .any(|ext| lower.ends_with(ext))
}

/// Lists a workspace archive: names and sizes of the first 5000 entries. zip and tar/tar.gz are
/// read natively; other formats use the system 7-Zip. Nothing is extracted.
#[tauri::command]
async fn list_archive_entries(
    store: State<'_, Store>,
    sup: State<'_, Sup>,
    workspace_id: String,
    session_id: Option<String>,
    path: String,
) -> R<ZipListing> {
    const LIMIT: usize = 5000;
    let lower = path.to_ascii_lowercase();
    if !is_archive(&lower) {
        return Err(orkivo_core::Error::InvalidInput("Not a supported archive.".into()).into());
    }
    let root = inspect_root(&store, &sup, &workspace_id, session_id.as_deref()).await?;
    let zip = [".zip", ".jar", ".war", ".apk"]
        .iter()
        .any(|e| lower.ends_with(e));
    let tar = [".tar", ".tar.gz", ".tgz"]
        .iter()
        .any(|e| lower.ends_with(e));
    let (entries, total) = if zip || tar {
        tauri::async_runtime::spawn_blocking(move || {
            if zip {
                workspace_inspector::list_zip(&root, &path, LIMIT)
            } else {
                orkivo_core::archive_preview::list_tar(&root, &path, LIMIT)
            }
        })
        .await
        .map_err(|e| orkivo_core::Error::Io(e.to_string()))??
    } else {
        orkivo_core::archive_preview::list_7z(&root, &path, LIMIT).await?
    };
    Ok(ZipListing { entries, total })
}

fn percent_encode(part: &str) -> String {
    part.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

fn percent_decode(part: &str) -> Option<String> {
    let bytes = part.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn preview_mime(path: &str) -> &'static str {
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "json" | "map" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "bmp" => "image/bmp",
        "pdf" => "application/pdf",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "txt" | "md" => "text/plain; charset=utf-8",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" | "oga" | "opus" => "audio/ogg",
        "flac" => "audio/flac",
        "m4a" | "aac" => "audio/mp4",
        "wasm" => "application/wasm",
        _ => "application/octet-stream",
    }
}

fn preview_response(roots: &PreviewRoots, uri_path: &str) -> tauri::http::Response<Vec<u8>> {
    let respond = |status: u16, mime: &str, body: Vec<u8>| {
        let preview = preview_base();
        tauri::http::Response::builder()
            .status(status)
            .header("Content-Type", mime)
            .header("X-Content-Type-Options", "nosniff")
            // The page may load its own folder's files and public https resources, nothing from the app.
            .header(
                "Content-Security-Policy",
                format!(
                    "default-src {preview} https: data: blob:; script-src {preview} https: 'unsafe-inline' 'unsafe-eval' blob:; \
                     style-src {preview} https: 'unsafe-inline'; img-src {preview} https: data: blob:; \
                     connect-src {preview} https:; frame-ancestors *; form-action 'none'"
                ),
            )
            .body(body)
            .unwrap()
    };
    let mut parts = uri_path.trim_start_matches('/').splitn(2, '/');
    let (Some(token), Some(rest)) = (parts.next(), parts.next()) else {
        return respond(404, "text/plain", b"Not found".to_vec());
    };
    let Some(root) = roots.0.lock().unwrap().get(token).cloned() else {
        return respond(
            404,
            "text/plain",
            b"Preview expired; open it again.".to_vec(),
        );
    };
    let Some(path) = rest
        .split('/')
        .map(percent_decode)
        .collect::<Option<Vec<_>>>()
        .map(|p| p.join("/"))
    else {
        return respond(400, "text/plain", b"Bad path".to_vec());
    };
    match workspace_inspector::read_asset(&root, &path, PREVIEW_MAX) {
        Ok(bytes) => respond(200, preview_mime(&path), bytes),
        Err(_) => respond(404, "text/plain", b"Not found".to_vec()),
    }
}

fn dbhub_dir<Rt: tauri::Runtime>(
    app: &tauri::AppHandle<Rt>,
) -> Result<std::path::PathBuf, orkivo_core::Error> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| orkivo_core::Error::Io(e.to_string()))?
        .join("dbhub"))
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DbhubOutcome {
    target: dbhub::Target,
    ok: bool,
    message: String,
}

#[tauri::command]
fn dbhub_list<Rt: tauri::Runtime>(app: tauri::AppHandle<Rt>) -> R<Vec<dbhub::Connection>> {
    let dir = dbhub_dir(&app)?;
    // Older connections may be read-write or lack the agent rules; their configs are rewritten.
    dbhub::upgrade(&dir)?;
    Ok(dbhub::list(&dir))
}

/// Saves the chosen connections, passwords removed, to a file the user picks.
#[tauri::command]
async fn dbhub_export<Rt: tauri::Runtime>(
    app: tauri::AppHandle<Rt>,
    names: Vec<String>,
) -> R<Option<String>> {
    if names.is_empty() {
        return Err(
            orkivo_core::Error::InvalidInput("Choose at least one connection.".into()).into(),
        );
    }
    let bytes = dbhub::export(&dbhub_dir(&app)?, &names)?;
    let Some(file) = rfd::AsyncFileDialog::new()
        .set_title("Export database connections")
        .set_file_name("orkivo-databases.json")
        .add_filter("Orkivo databases", &["json"])
        .save_file()
        .await
    else {
        return Ok(None);
    };
    let mut out = file.path().to_path_buf();
    if out
        .extension()
        .is_none_or(|e| !e.eq_ignore_ascii_case("json"))
    {
        out.set_extension("json");
    }
    std::fs::write(&out, bytes).map_err(orkivo_core::Error::from)?;
    Ok(Some(out.to_string_lossy().into_owned()))
}

/// Reads an export file the user picks; nothing is added until the user reviews each connection.
#[tauri::command]
async fn dbhub_open_import() -> R<Option<Vec<dbhub::Shared>>> {
    let Some(file) = rfd::AsyncFileDialog::new()
        .set_title("Import database connections")
        .add_filter("Orkivo databases", &["json"])
        .pick_file()
        .await
    else {
        return Ok(None);
    };
    let bytes = std::fs::read(file.path()).map_err(orkivo_core::Error::from)?;
    Ok(Some(dbhub::parse_import(&bytes)?))
}

/// Provider commands that `dbhub_add` would run; they carry the config path, never the DSN.
#[tauri::command]
fn dbhub_preview<Rt: tauri::Runtime>(
    app: tauri::AppHandle<Rt>,
    name: String,
    targets: Vec<dbhub::Target>,
) -> R<Vec<String>> {
    let name = dbhub::check_name(&name)?;
    let path = dbhub::config_path(&dbhub_dir(&app)?, name);
    Ok(targets
        .iter()
        .map(|t| {
            format!(
                "{} {}",
                t.provider.executable(),
                dbhub::add_args(t.provider, name, &path).join(" ")
            )
        })
        .collect())
}

/// Saves the connection (always read-only) and registers it in each account.
#[tauri::command]
async fn dbhub_add<Rt: tauri::Runtime>(
    app: tauri::AppHandle<Rt>,
    store: State<'_, Store>,
    name: String,
    dsn: String,
    targets: Vec<dbhub::Target>,
) -> R<Vec<DbhubOutcome>> {
    let name = dbhub::check_name(&name)?.to_owned();
    let engine = dbhub::engine(&dsn)?;
    if targets.is_empty() {
        return Err(orkivo_core::Error::InvalidInput("choose at least one account".into()).into());
    }
    let dir = dbhub_dir(&app)?;
    if dbhub::get(&dir, &name).is_ok() {
        return Err(
            orkivo_core::Error::InvalidInput(format!("a connection named {name} exists")).into(),
        );
    }
    let mut conn = dbhub::Connection {
        name: name.clone(),
        engine,
        readonly: true,
        targets: vec![],
    };
    let path = dbhub::save(&dir, &name, &dsn, &conn)?;
    let mut outcomes = Vec::new();
    for target in targets {
        let result = match account_home(&store, target.provider, target.account_id.clone()).await {
            Ok(home) => dbhub::run(
                &store,
                target.provider,
                home.as_deref(),
                &dbhub::add_args(target.provider, &name, &path),
            )
            .await
            .map_err(|e| e.to_string()),
            Err(e) => Err(e.message),
        };
        if result.is_ok() {
            conn.targets.push(target.clone());
        }
        outcomes.push(DbhubOutcome {
            target,
            ok: result.is_ok(),
            message: result.err().unwrap_or_default(),
        });
    }
    if conn.targets.is_empty() {
        dbhub::delete_files(&dir, &name)?;
    } else {
        dbhub::save(&dir, &name, &dsn, &conn)?;
    }
    Ok(outcomes)
}

/// Unregisters the connection from its accounts and deletes its files (the database is untouched).
#[tauri::command]
async fn dbhub_remove<Rt: tauri::Runtime>(
    app: tauri::AppHandle<Rt>,
    store: State<'_, Store>,
    name: String,
) -> R<Vec<DbhubOutcome>> {
    let dir = dbhub_dir(&app)?;
    let conn = dbhub::get(&dir, &name)?;
    let mut outcomes = Vec::new();
    for target in conn.targets {
        let result = match account_home(&store, target.provider, target.account_id.clone()).await {
            Ok(home) => dbhub::run(
                &store,
                target.provider,
                home.as_deref(),
                &dbhub::remove_args(target.provider, &conn.name),
            )
            .await
            .map_err(|e| e.to_string()),
            Err(e) => Err(e.message),
        };
        outcomes.push(DbhubOutcome {
            target,
            ok: result.is_ok(),
            message: result.err().unwrap_or_default(),
        });
    }
    dbhub::delete_files(&dir, &conn.name)?;
    Ok(outcomes)
}

#[tauri::command]
fn extension_support(provider: ProviderKind) -> inventory::ExtensionSupport {
    inventory::support(provider)
}

/// Installed plugins and Skills of one account (read-only).
#[tauri::command]
async fn installed_extensions(
    store: State<'_, Store>,
    provider: ProviderKind,
    account_id: Option<String>,
) -> R<inventory::Inventory> {
    let home = account_home(&store, provider, account_id).await?;
    Ok(inventory::installed(&store, provider, home.as_deref()).await?)
}

/// Plugin catalog of the account's configured marketplaces (read-only).
#[tauri::command]
async fn available_plugins(
    store: State<'_, Store>,
    provider: ProviderKind,
    account_id: Option<String>,
) -> R<Vec<inventory::AvailablePlugin>> {
    let home = account_home(&store, provider, account_id).await?;
    Ok(inventory::available(&store, provider, home.as_deref()).await?)
}

/// Installs, removes, enables or disables one plugin in one account (user scope).
#[tauri::command]
async fn change_plugin(
    store: State<'_, Store>,
    provider: ProviderKind,
    account_id: Option<String>,
    action: inventory::PluginAction,
    plugin_id: String,
    approve_code: bool,
) -> R<String> {
    let home = account_home(&store, provider, account_id).await?;
    Ok(inventory::change_plugin(
        &store,
        provider,
        home.as_deref(),
        action,
        &plugin_id,
        approve_code,
    )
    .await?)
}

/// Reads a skill folder the user picked, for review before install (read-only).
#[tauri::command]
async fn preview_skill(source_dir: String) -> R<inventory::SkillPreview> {
    tauri::async_runtime::spawn_blocking(move || inventory::preview_skill(&source_dir))
        .await
        .map_err(|_| orkivo_core::Error::Io("skill task failed".into()))?
        .map_err(Into::into)
}

/// Saves a share package with the chosen account Skills and plugins; None if the user cancels.
#[tauri::command]
async fn export_share_package(
    store: State<'_, Store>,
    provider: ProviderKind,
    account_id: Option<String>,
    skills: Vec<String>,
    plugins: Vec<String>,
) -> R<Option<String>> {
    if skills.is_empty() && plugins.is_empty() {
        return Err(orkivo_core::Error::InvalidInput(
            "Choose at least one skill or plugin.".into(),
        )
        .into());
    }
    let home = account_home(&store, provider, account_id).await?;
    let Some(file) = rfd::AsyncFileDialog::new()
        .set_title("Export Skills and plugins")
        .set_file_name("orkivo-share.zip")
        .add_filter("Orkivo share package", &["zip"])
        .save_file()
        .await
    else {
        return Ok(None);
    };
    let mut out = file.path().to_path_buf();
    if out
        .extension()
        .is_none_or(|e| !e.eq_ignore_ascii_case("zip"))
    {
        out.set_extension("zip");
    }
    let shown = out.to_string_lossy().into_owned();
    tauri::async_runtime::spawn_blocking(move || {
        orkivo_core::share::export(provider, home.as_deref(), &skills, &plugins, &out)
    })
    .await
    .map_err(|_| orkivo_core::Error::Io("export task failed".into()))??;
    Ok(Some(shown))
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenedPackage {
    path: String,
    preview: orkivo_core::share::PackagePreview,
}

/// Picks a share package and returns what it holds, for review; nothing is installed.
#[tauri::command]
async fn open_share_package() -> R<Option<OpenedPackage>> {
    let Some(file) = rfd::AsyncFileDialog::new()
        .set_title("Import Skills and plugins")
        .add_filter("Orkivo share package", &["zip"])
        .pick_file()
        .await
    else {
        return Ok(None);
    };
    let path = file.path().to_path_buf();
    let preview = tauri::async_runtime::spawn_blocking({
        let path = path.clone();
        move || orkivo_core::share::preview(&path)
    })
    .await
    .map_err(|_| orkivo_core::Error::Io("package task failed".into()))??;
    Ok(Some(OpenedPackage {
        path: path.to_string_lossy().into_owned(),
        preview,
    }))
}

/// Imports the chosen items of a package into one account. Skills never overwrite; plugins need
/// `approve_code`. Returns a line per item; fails if any item failed.
#[tauri::command]
async fn import_share_package(
    store: State<'_, Store>,
    provider: ProviderKind,
    account_id: Option<String>,
    path: String,
    skills: Vec<String>,
    plugins: Vec<String>,
    approve_code: bool,
) -> R<String> {
    let path = std::path::PathBuf::from(path);
    if path
        .extension()
        .is_none_or(|e| !e.eq_ignore_ascii_case("zip"))
        || !path.is_file()
    {
        return Err(orkivo_core::Error::InvalidInput(
            "Pick an Orkivo share package (.zip).".into(),
        )
        .into());
    }
    let home = account_home(&store, provider, account_id).await?;
    let preview = {
        let path = path.clone();
        tauri::async_runtime::spawn_blocking(move || orkivo_core::share::preview(&path))
            .await
            .map_err(|_| orkivo_core::Error::Io("package task failed".into()))??
    };
    let mut lines = Vec::new();
    let mut failed = false;
    for name in skills {
        let (home, path, n) = (home.clone(), path.clone(), name.clone());
        let r = tauri::async_runtime::spawn_blocking(move || {
            orkivo_core::share::import_skill(provider, home.as_deref(), &path, &n)
        })
        .await
        .map_err(|_| orkivo_core::Error::Io("import task failed".into()))?;
        failed |= r.is_err();
        lines.push(match r {
            Ok(()) => format!("skill {name}: installed"),
            Err(e) => format!("skill {name}: {e}"),
        });
    }
    for id in plugins {
        let Some(p) = preview.plugins.iter().find(|p| p.id == id) else {
            failed = true;
            lines.push(format!("plugin {id}: not in this package"));
            continue;
        };
        let r =
            orkivo_core::share::import_plugin(&store, provider, home.as_deref(), p, approve_code)
                .await;
        failed |= r.is_err();
        lines.push(match r {
            Ok(_) => format!("plugin {id}: installed"),
            Err(e) => format!("plugin {id}: {e}"),
        });
    }
    if failed {
        return Err(orkivo_core::Error::InvalidInput(lines.join("\n")).into());
    }
    Ok(lines.join("\n"))
}

/// Copies a skill folder into one account; never overwrites an existing skill.
#[tauri::command]
async fn install_skill(
    store: State<'_, Store>,
    provider: ProviderKind,
    account_id: Option<String>,
    source_dir: String,
) -> R<String> {
    let home = account_home(&store, provider, account_id).await?;
    tauri::async_runtime::spawn_blocking(move || {
        inventory::install_skill(provider, home.as_deref(), &source_dir)
    })
    .await
    .map_err(|_| orkivo_core::Error::Io("skill task failed".into()))?
    .map_err(Into::into)
}

#[tauri::command]
async fn plugin_details(
    store: State<'_, Store>,
    provider: ProviderKind,
    account_id: Option<String>,
    plugin_id: String,
) -> R<String> {
    let home = account_home(&store, provider, account_id).await?;
    Ok(inventory::details(&store, provider, home.as_deref(), &plugin_id).await?)
}

#[tauri::command]
async fn remove_account(store: State<'_, Store>, id: String) -> R<()> {
    Ok(store.remove_account(&id).await?)
}

#[tauri::command]
async fn set_default_account(store: State<'_, Store>, id: String) -> R<()> {
    Ok(store.set_default_account(&id).await?)
}

#[tauri::command]
async fn set_account_model(
    store: State<'_, Store>,
    id: String,
    model: Option<String>,
) -> R<Account> {
    Ok(store.set_account_model(&id, model.as_deref()).await?)
}

#[tauri::command]
async fn list_providers() -> R<Vec<ProviderStatus>> {
    tauri::async_runtime::spawn_blocking(provider::detect_all)
        .await
        .map_err(|_| orkivo_core::Error::Io("detection task failed".into()).into())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProfileView {
    #[serde(flatten)]
    profile: ConnectionProfile,
    /// PATH now resolves to a different executable (typically a provider auto-update).
    /// Launches keep using the confirmed one until the user re-confirms.
    path_now: Option<String>,
}

#[tauri::command]
async fn list_connection_profiles(store: State<'_, Store>) -> R<Vec<ProfileView>> {
    let path = std::env::var_os("PATH");
    Ok(store
        .list_profiles()
        .await?
        .into_iter()
        .map(|profile| {
            let path_now = ProviderKind::parse(&profile.provider_kind)
                .and_then(|k| provider::locate(k, path.as_deref()))
                .and_then(|p| std::fs::canonicalize(p).ok())
                .map(|p| p.to_string_lossy().into_owned())
                .filter(|p| *p != profile.executable_path);
            ProfileView { profile, path_now }
        })
        .collect())
}

/// The user confirms the executable found on PATH for `kind`; it must pass the trust policy.
#[tauri::command]
async fn confirm_executable(store: State<'_, Store>, kind: ProviderKind) -> R<ConnectionProfile> {
    let path = std::env::var_os("PATH");
    let found = provider::locate(kind, path.as_deref()).ok_or(orkivo_core::Error::NotFound)?;
    let t = verify_executable(&found)?;
    Ok(store
        .upsert_profile(
            kind,
            kind.label(),
            &t.path.to_string_lossy(),
            &t.fingerprint,
        )
        .await?)
}

#[tauri::command]
async fn start_session(
    sup: State<'_, Sup>,
    workspace_id: String,
    profile_id: String,
    launch: Option<orkivo_core::session::LaunchOptions>,
    rows: u16,
    cols: u16,
    on_event: Channel<InvokeResponseBody>,
) -> R<SessionRecord> {
    Ok(sup
        .start_with(
            &workspace_id,
            &profile_id,
            &launch.unwrap_or_default(),
            rows,
            cols,
            channel_sink(on_event),
        )
        .await?)
}

/// A plain shell for a split pane, started in `cwd` or the workspace folder.
#[tauri::command]
#[allow(clippy::too_many_arguments)] // Tauri injects state; the IPC arguments are flat by design.
async fn start_shell(
    store: State<'_, Store>,
    sup: State<'_, Sup>,
    workspace_id: String,
    cwd: Option<String>,
    host_id: Option<String>,
    rows: u16,
    cols: u16,
    on_event: Channel<InvokeResponseBody>,
) -> R<String> {
    // A pane on an SSH host runs `ssh` instead of a local shell.
    if let Some(host_id) = host_id {
        let host = store.get_ssh_host(&host_id).await?;
        return Ok(sup.start_ssh(&host, rows, cols, channel_sink(on_event))?);
    }
    let cwd = match cwd {
        Some(cwd) => cwd,
        // A plain terminal tab (no workspace) starts in the home folder, like a normal terminal.
        None if workspace_id.is_empty() => std::env::home_dir()
            .map(|home| home.to_string_lossy().into_owned())
            .ok_or_else(|| orkivo_core::Error::InvalidInput("home folder not found".into()))?,
        None => workspace_folder(&store, &workspace_id).await?,
    };
    Ok(sup.start_shell(&cwd, rows, cols, channel_sink(on_event))?)
}

#[tauri::command]
async fn list_ssh_hosts(store: State<'_, Store>) -> R<Vec<orkivo_core::ssh_hosts::SshHost>> {
    Ok(store.list_ssh_hosts().await?)
}

#[tauri::command]
async fn add_ssh_host(
    store: State<'_, Store>,
    name: String,
    destination: String,
    port: Option<i64>,
) -> R<orkivo_core::ssh_hosts::SshHost> {
    Ok(store.add_ssh_host(&name, &destination, port).await?)
}

/// Forgets the host only; panes already open stay until closed.
#[tauri::command]
async fn remove_ssh_host(store: State<'_, Store>, id: String) -> R<()> {
    Ok(store.remove_ssh_host(&id).await?)
}

/// Called once per page load: stops shells from a previous page that no tab re-attaches.
#[tauri::command]
fn stop_orphan_shells(sup: State<'_, Sup>, keep: Vec<String>) -> usize {
    sup.stop_shells(&keep)
}

/// Git branch of a live pane's current folder (follows `cd` on Linux).
#[tauri::command]
async fn session_branch(sup: State<'_, Sup>, id: String) -> R<Option<String>> {
    let cwd = sup.cwd(&id)?;
    Ok(workspace_inspector::current_branch(&cwd).await?)
}

#[tauri::command]
fn session_cwd(sup: State<'_, Sup>, id: String) -> R<String> {
    Ok(sup.cwd(&id)?)
}

/// Changes a shell pane to `dir` (path bar navigation); returns the folder.
#[tauri::command]
fn session_cd(sup: State<'_, Sup>, id: String, dir: String) -> R<String> {
    Ok(sup.cd(&id, &dir)?)
}

#[tauri::command]
async fn workspace_branch(store: State<'_, Store>, workspace_id: String) -> R<Option<String>> {
    let root = workspace_folder(&store, &workspace_id).await?;
    Ok(workspace_inspector::current_branch(&root).await?)
}

#[tauri::command]
fn attach_session(
    sup: State<'_, Sup>,
    id: String,
    on_event: Channel<InvokeResponseBody>,
) -> R<Response> {
    // `[sent: u64 LE][scrollback]`: the UI continues its cumulative acks from `sent`.
    let (sent, back) = sup.attach(&id, channel_sink(on_event))?;
    let mut frame = sent.to_le_bytes().to_vec();
    frame.extend_from_slice(&back);
    Ok(Response::new(frame))
}

#[tauri::command]
fn write_session_input(sup: State<'_, Sup>, id: String, data: String) -> R<()> {
    Ok(sup.write(&id, data.as_bytes())?)
}

#[tauri::command]
fn resize_session(sup: State<'_, Sup>, id: String, rows: u16, cols: u16) -> R<()> {
    Ok(sup.resize(&id, rows, cols)?)
}

#[tauri::command]
fn ack_session_output(sup: State<'_, Sup>, id: String, total: u64) -> R<()> {
    Ok(sup.ack(&id, total)?)
}

#[tauri::command]
fn stop_session(sup: State<'_, Sup>, id: String) -> R<()> {
    Ok(sup.stop(&id)?)
}

/// Native folder picker (XDG portal on Linux, NSOpenPanel on macOS). The result is only a
/// suggestion for the form; `create_workspace` validates it like typed input.
#[tauri::command]
async fn pick_folder() -> Option<String> {
    rfd::AsyncFileDialog::new()
        .set_title("Choose workspace folder")
        .pick_folder()
        .await
        .map(|f| f.path().to_string_lossy().into_owned())
}

/// Blocking credential-store calls (D-Bus, Keychain) run off the async runtime.
async fn secrets_call<T: Send + 'static>(
    s: &Secrets,
    f: impl FnOnce(&dyn SecretStore) -> orkivo_core::Result<T> + Send + 'static,
) -> R<T> {
    let s = s.clone();
    tauri::async_runtime::spawn_blocking(move || f(s.as_ref()))
        .await
        .map_err(|_| orkivo_core::Error::Io("credential store task failed".into()))?
        .map_err(Into::into)
}

/// Write-only: no command returns the key.
#[tauri::command]
async fn set_api_key(secrets: State<'_, Secrets>, key: String) -> R<()> {
    secrets_call(&secrets, move |s| s.set(&key)).await
}

#[tauri::command]
async fn has_api_key(secrets: State<'_, Secrets>) -> R<bool> {
    secrets_call(&secrets, |s| s.get().map(|k| k.is_some())).await
}

#[tauri::command]
async fn delete_api_key(secrets: State<'_, Secrets>) -> R<()> {
    secrets_call(&secrets, |s| s.delete()).await
}

/// Checks the stored key with a request that runs no inference (`GET /v1/models`).
#[tauri::command]
async fn check_api_key(api: State<'_, Api>, secrets: State<'_, Secrets>) -> R<()> {
    let key = secrets_call(&secrets, |s| s.get())
        .await?
        .ok_or(orkivo_core::Error::NoApiKey)?;
    Ok(api.check_key(&key).await?)
}

/// Models a provider login can use, from the provider itself: Codex app-server `model/list`
/// per account, Claude via the Anthropic Models API with the saved key (Claude Code has no list command).
#[tauri::command]
async fn list_models(
    store: State<'_, Store>,
    api: State<'_, Api>,
    secrets: State<'_, Secrets>,
    provider: ProviderKind,
    account_id: Option<String>,
) -> R<Vec<orkivo_core::usage::ModelInfo>> {
    match provider {
        ProviderKind::Codex => {
            Ok(orkivo_core::usage::codex_models(&store, account_id.as_deref()).await?)
        }
        ProviderKind::ClaudeCode => {
            let key = secrets_call(&secrets, |s| s.get())
                .await?
                .ok_or(orkivo_core::Error::NoApiKey)?;
            Ok(api.list_models(&key).await?)
        }
    }
}

#[tauri::command]
fn list_profiles() -> Vec<Profile> {
    PROFILES.to_vec()
}

#[tauri::command]
async fn list_conversations(store: State<'_, Store>, workspace_id: String) -> R<Vec<Conversation>> {
    Ok(store.list_conversations(&workspace_id).await?)
}

#[tauri::command]
async fn create_conversation(
    store: State<'_, Store>,
    workspace_id: String,
    profile: Option<String>,
) -> R<Conversation> {
    Ok(store
        .create_conversation(&workspace_id, profile.as_deref())
        .await?)
}

#[tauri::command]
async fn get_conversation(store: State<'_, Store>, id: String) -> R<ConversationDetail> {
    Ok(store.get_conversation(&id).await?)
}

#[tauri::command]
async fn pick_attachment() -> Option<String> {
    rfd::AsyncFileDialog::new()
        .set_title("Choose a text document to attach")
        .add_filter("Text", &["txt", "md", "markdown", "csv", "json", "log"])
        .add_filter("All files", &["*"])
        .pick_file()
        .await
        .map(|f| f.path().to_string_lossy().into_owned())
}

#[tauri::command]
async fn preview_attachment(path: String) -> R<AttachmentPreview> {
    tauri::async_runtime::spawn_blocking(move || chat::preview_attachment(&path))
        .await
        .map_err(|_| orkivo_core::Error::Io("preview task failed".into()))?
        .map_err(Into::into)
}

#[tauri::command]
async fn reapprove_attachment(
    store: State<'_, Store>,
    id: String,
    path: String,
    sha256: String,
) -> R<()> {
    Ok(store.reapprove_attachment(&id, &path, &sha256).await?)
}

/// Saves a conversation (or one reply) as Markdown. The path comes from the native save
/// dialog, which also confirms overwrites; the webview never supplies a path. Returns the
/// saved path, or `None` if the user cancelled.
#[tauri::command]
async fn save_markdown(
    store: State<'_, Store>,
    conversation_id: String,
    message_id: Option<String>,
) -> R<Option<String>> {
    let detail = store.get_conversation(&conversation_id).await?;
    let text = chat::to_markdown(&detail, message_id.as_deref())?;
    let stem = chat::file_stem(&detail.conversation.title);
    let Some(file) = rfd::AsyncFileDialog::new()
        .set_title("Save as Markdown")
        .set_file_name(format!("{stem}.md"))
        .add_filter("Markdown", &["md"])
        .save_file()
        .await
    else {
        return Ok(None);
    };
    let path = file.path().to_path_buf();
    tauri::async_runtime::spawn_blocking({
        let path = path.clone();
        move || chat::write_atomic(&path, &text)
    })
    .await
    .map_err(|_| orkivo_core::Error::Io("save task failed".into()))??;
    let saved = path.to_string_lossy().into_owned();
    store
        .record_export(&conversation_id, message_id.as_deref(), &saved)
        .await?;
    Ok(Some(saved))
}

/// Deletes one conversation. Refused while it has a running reply.
#[tauri::command]
async fn delete_conversation(
    store: State<'_, Store>,
    turns: State<'_, Turns>,
    id: String,
) -> R<()> {
    let _guard = turns.begin(&id)?; // BUSY while a reply streams; blocks new sends meanwhile
    Ok(store.delete_conversation(&id).await?)
}

/// Where Orkivo keeps its database, shown on the Privacy page.
#[tauri::command]
fn data_folder<Rt: tauri::Runtime>(app: tauri::AppHandle<Rt>) -> R<String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| orkivo_core::Error::Io(e.to_string()))?;
    Ok(dir.to_string_lossy().into_owned())
}

/// Writes every conversation as Markdown into a new folder inside one the user picks in the
/// native dialog. Returns the new folder, or `None` if the user cancelled.
#[tauri::command]
async fn export_all_history(store: State<'_, Store>) -> R<Option<String>> {
    let files = store.all_markdown().await?;
    let Some(parent) = rfd::AsyncFileDialog::new()
        .set_title("Choose where to put the export folder")
        .pick_folder()
        .await
    else {
        return Ok(None);
    };
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or_default();
    let parent = parent.path().to_path_buf();
    let dir = tauri::async_runtime::spawn_blocking(move || {
        chat::write_export(&parent, &stamp.to_string(), &files)
    })
    .await
    .map_err(|_| orkivo_core::Error::Io("export task failed".into()))??;
    Ok(Some(dir.to_string_lossy().into_owned()))
}

/// Deletes Orkivo's records and the saved API key. Never touches documents, exported files or
/// provider CLI data. Refused while a session or a reply is running.
#[tauri::command]
async fn delete_all_data(
    store: State<'_, Store>,
    sup: State<'_, Sup>,
    turns: State<'_, Turns>,
    secrets: State<'_, Secrets>,
    host_slot: State<'_, HostSlot>,
    host_secrets: State<'_, HostSecrets>,
    confirm: String,
) -> R<()> {
    if confirm != "DELETE" {
        return Err(orkivo_core::Error::InvalidInput("type DELETE to confirm".into()).into());
    }
    if !sup.active_ids().is_empty() || !turns.is_idle() {
        return Err(orkivo_core::Error::Busy.into());
    }
    let remotes = store.list_remote_hosts().await?;
    store.delete_all().await?;
    for r in remotes {
        secrets_call(&remote_key(&r.id), |s| s.delete()).await?;
    }
    if let Some(h) = host_slot.lock().await.take() {
        h.stop();
    }
    secrets_call(&host_secrets.0, |s| s.delete()).await?;
    secrets_call(&secrets, |s| s.delete()).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HostStatus {
    /// `ip:port` while running.
    address: Option<String>,
    fingerprint: Option<String>,
    devices: Vec<HostDevice>,
}

#[tauri::command]
async fn host_status(store: State<'_, Store>, slot: State<'_, HostSlot>) -> R<HostStatus> {
    let slot = slot.lock().await;
    Ok(HostStatus {
        address: slot.as_ref().map(|h| h.local_addr().to_string()),
        fingerprint: slot.as_ref().map(|h| h.fingerprint.clone()),
        devices: store.list_devices().await?,
    })
}

/// Starts the Host on one address of this machine, e.g. its Tailscale IP and a port.
#[tauri::command]
async fn host_start(
    store: State<'_, Store>,
    sup: State<'_, Sup>,
    slot: State<'_, HostSlot>,
    host_secrets: State<'_, HostSecrets>,
    address: String,
) -> R<HostStatus> {
    let addr: std::net::SocketAddr = address.trim().parse().map_err(|_| {
        orkivo_core::Error::InvalidInput("enter an address and port, like 100.64.0.1:47300".into())
    })?;
    host::check_bind(addr)?;
    let mut guard = slot.lock().await;
    if guard.is_some() {
        return Err(orkivo_core::Error::Conflict("the Host is already on".into()).into());
    }
    // Reuse the stored identity so paired devices keep trusting this machine.
    let id = secrets_call(&host_secrets.0, |s| match s.get()? {
        Some(v) => HostIdentity::from_secret(&v),
        None => {
            let id = HostIdentity::generate()?;
            s.set(&id.to_secret())?;
            Ok(id)
        }
    })
    .await?;
    let h = Host::start(addr, id, store.inner().clone(), sup.inner().clone()).await?;
    store
        .audit("host_started", None, Some(&h.local_addr().to_string()))
        .await?;
    *guard = Some(h);
    drop(guard);
    host_status(store, slot).await
}

#[tauri::command]
async fn host_stop(store: State<'_, Store>, slot: State<'_, HostSlot>) -> R<()> {
    if let Some(h) = slot.lock().await.take() {
        h.stop();
        store
            .audit("host_stopped", None, Some(&h.local_addr().to_string()))
            .await?;
    }
    Ok(())
}

/// Shares a running session with paired devices, or stops sharing it (ends remote views).
#[tauri::command]
async fn set_session_shared(
    store: State<'_, Store>,
    sup: State<'_, Sup>,
    id: String,
    shared: bool,
) -> R<()> {
    sup.set_shared(&id, shared)?;
    let event = if shared { "shared" } else { "unshared" };
    store.audit(event, None, None).await?;
    Ok(())
}

#[tauri::command]
fn shared_sessions(sup: State<'_, Sup>) -> Vec<String> {
    sup.shared_ids()
}

/// Client side: pairs this device with a Host using the code and fingerprint shown there.
#[tauri::command]
async fn remote_pair(
    store: State<'_, Store>,
    address: String,
    fingerprint: String,
    code: String,
    name: String,
) -> R<RemoteHost> {
    let addr = parse_addr(&address)?;
    let fingerprint = fingerprint.trim().replace(':', "").to_ascii_lowercase();
    if fingerprint.len() != 64 || !fingerprint.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(orkivo_core::Error::InvalidInput(
            "the fingerprint is the 64 characters shown on the Host".into(),
        )
        .into());
    }
    let (device_id, key) = host::pair(addr, &fingerprint, &code, &name).await?;
    let rec = store
        .insert_remote_host(&addr.to_string(), &fingerprint, &device_id)
        .await?;
    if let Err(e) = secrets_call(&remote_key(&rec.id), move |s| s.set(&key)).await {
        let _ = store.delete_remote_host(&rec.id).await;
        return Err(e);
    }
    Ok(rec)
}

#[tauri::command]
async fn remote_hosts(store: State<'_, Store>) -> R<Vec<RemoteHost>> {
    Ok(store.list_remote_hosts().await?)
}

#[tauri::command]
async fn remote_forget(store: State<'_, Store>, id: String) -> R<()> {
    store.get_remote_host(&id).await?;
    secrets_call(&remote_key(&id), |s| s.delete()).await?;
    Ok(store.delete_remote_host(&id).await?)
}

/// The paired Host's address, fingerprint and this device's key.
async fn remote_creds(store: &Store, id: &str) -> R<(std::net::SocketAddr, String, String)> {
    let rec = store.get_remote_host(id).await?;
    let key = secrets_call(&remote_key(id), |s| s.get())
        .await?
        .ok_or_else(|| {
            orkivo_core::Error::InvalidInput("this device's key is missing; pair it again".into())
        })?;
    Ok((parse_addr(&rec.address)?, rec.fingerprint, key))
}

#[tauri::command]
async fn remote_sessions(store: State<'_, Store>, id: String) -> R<Vec<RemoteSession>> {
    let (addr, fp, key) = remote_creds(&store, &id).await?;
    Ok(host::remote_list(addr, &fp, &key).await?)
}

#[derive(Serialize)]
#[serde(
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    tag = "kind"
)]
enum RemoteJson {
    Lagged,
    Ended { exit_code: Option<i64> },
    Stop { ok: bool, message: Option<String> },
}

/// Read-only: output arrives as raw bytes, `lagged` and `ended` as JSON. Replaces any earlier
/// watch in this window.
#[tauri::command]
async fn remote_watch(
    store: State<'_, Store>,
    watch: State<'_, RemoteWatch>,
    id: String,
    session: String,
    on_event: Channel<InvokeResponseBody>,
) -> R<()> {
    let (addr, fp, key) = remote_creds(&store, &id).await?;
    let (mut stream, control) = host::remote_watch(addr, &fp, &key, &session).await?;
    let task = tauri::async_runtime::spawn(async move {
        let mut ended = false;
        while let Some(e) = stream.next().await {
            let ok = match e {
                RemoteEvent::Output(b) => on_event.send(InvokeResponseBody::Raw(b)).is_ok(),
                RemoteEvent::Lagged => on_event.send(json(RemoteJson::Lagged)).is_ok(),
                RemoteEvent::Ended { exit_code } => {
                    ended = true;
                    let _ = on_event.send(json(RemoteJson::Ended { exit_code }));
                    break;
                }
                RemoteEvent::StopResult { ok, message } => on_event
                    .send(json(RemoteJson::Stop { ok, message }))
                    .is_ok(),
                RemoteEvent::Sessions(_) => true,
            };
            if !ok {
                break;
            }
        }
        if !ended {
            // Connection lost or the Host stopped.
            let _ = on_event.send(json(RemoteJson::Ended { exit_code: None }));
        }
        stream.close().await;
    });
    if let Some((old, ..)) = watch.lock().unwrap().replace((task, control, session)) {
        old.abort();
    }
    Ok(())
}

/// Asks the Host to stop the watched session; the answer arrives as a `stop` event.
#[tauri::command]
fn remote_stop(watch: State<'_, RemoteWatch>) -> R<()> {
    let w = watch.lock().unwrap();
    let (_, control, session) = w.as_ref().ok_or(orkivo_core::Error::NotRunning)?;
    Ok(control.stop(session)?)
}

#[tauri::command]
fn remote_unwatch(watch: State<'_, RemoteWatch>) {
    if let Some((t, ..)) = watch.lock().unwrap().take() {
        t.abort();
    }
}

/// Newest first; never contains session output, keys or codes.
#[tauri::command]
async fn host_audit(store: State<'_, Store>) -> R<Vec<AuditEntry>> {
    Ok(store.list_audit(200).await?)
}

#[tauri::command]
async fn host_pairing_code(slot: State<'_, HostSlot>, can_stop: bool) -> R<PairingCode> {
    let slot = slot.lock().await;
    let h = slot.as_ref().ok_or(orkivo_core::Error::NotRunning)?;
    Ok(h.pairing_code(can_stop)?)
}

#[tauri::command]
async fn host_revoke(store: State<'_, Store>, slot: State<'_, HostSlot>, id: String) -> R<()> {
    match slot.lock().await.as_ref() {
        Some(h) => h.revoke(&id).await?,
        None => host::revoke_device(&store, &id).await?,
    }
    Ok(())
}

/// Streams one turn. Resolves with the final assistant message; Stop uses `cancel_turn`.
#[tauri::command]
async fn send_message(
    store: State<'_, Store>,
    api: State<'_, Api>,
    secrets: State<'_, Secrets>,
    turns: State<'_, Turns>,
    turn: NewTurn,
    on_event: Channel<TurnEvent>,
) -> R<ChatMessage> {
    let guard = turns.begin(&turn.conversation_id)?;
    let key = secrets_call(&secrets, |s| s.get())
        .await?
        .ok_or(orkivo_core::Error::NoApiKey)?;
    Ok(
        chat::run_turn(&store, &api, &key, turn, &guard.cancel, |ev| {
            let _ = on_event.send(ev);
        })
        .await?,
    )
}

#[tauri::command]
fn cancel_turn(turns: State<'_, Turns>, conversation_id: String) -> R<()> {
    Ok(turns.cancel(&conversation_id)?)
}

/// Release builds always use the official endpoint; debug builds may point at a local fake
/// server for UAT without provider calls.
fn api_base_url() -> String {
    #[cfg(debug_assertions)]
    if let Ok(url) = std::env::var("ORKIVO_ANTHROPIC_BASE_URL") {
        return url;
    }
    anthropic::DEFAULT_BASE_URL.to_owned()
}

#[tauri::command]
async fn local_api_usage(store: State<'_, Store>) -> R<usage::LocalApiUsage> {
    Ok(usage::local_api_usage(&store).await?)
}

#[tauri::command]
async fn codex_usage(store: State<'_, Store>, account_id: String) -> R<()> {
    Ok(usage::refresh_codex(&store, &account_id).await?)
}

#[tauri::command]
async fn account_usage_snapshots(store: State<'_, Store>) -> R<Vec<usage::UsageSnapshot>> {
    Ok(usage::snapshots(&store).await?)
}

#[tauri::command]
async fn list_sessions(sup: State<'_, Sup>) -> R<Vec<SessionRecord>> {
    Ok(sup.list_sessions(100).await?)
}

/// Folder the Files/Changes tools inspect: the selected pane's current folder when given, else the workspace folder.
async fn inspect_root(
    store: &Store,
    sup: &Sup,
    workspace_id: &str,
    session_id: Option<&str>,
) -> Result<String, orkivo_core::Error> {
    match session_id {
        Some(id) => sup.cwd(id),
        None => workspace_folder(store, workspace_id).await,
    }
}

async fn workspace_folder(store: &Store, workspace_id: &str) -> Result<String, orkivo_core::Error> {
    store
        .get_workspace(workspace_id)
        .await?
        .root_path
        .ok_or_else(|| orkivo_core::Error::InvalidInput("This workspace has no folder.".into()))
}

#[tauri::command]
async fn list_workspace_files(
    store: State<'_, Store>,
    sup: State<'_, Sup>,
    workspace_id: String,
    session_id: Option<String>,
    path: String,
) -> R<DirectoryListing> {
    let root = inspect_root(&store, &sup, &workspace_id, session_id.as_deref()).await?;
    let listing = tauri::async_runtime::spawn_blocking(move || {
        workspace_inspector::list_directory(&root, &path)
    })
    .await
    .map_err(|error| orkivo_core::Error::Io(error.to_string()))??;
    Ok(listing)
}

/// Creates an empty file or folder in the workspace (never overwrites).
#[tauri::command]
async fn create_workspace_entry(
    store: State<'_, Store>,
    sup: State<'_, Sup>,
    workspace_id: String,
    session_id: Option<String>,
    parent: String,
    name: String,
    directory: bool,
) -> R<String> {
    let root = inspect_root(&store, &sup, &workspace_id, session_id.as_deref()).await?;
    Ok(tauri::async_runtime::spawn_blocking(move || {
        workspace_inspector::create_entry(&root, &parent, &name, directory)
    })
    .await
    .map_err(|e| orkivo_core::Error::Io(e.to_string()))??)
}

/// Permanently deletes a file or folder in the workspace (the UI confirms first).
#[tauri::command]
async fn delete_workspace_entry(
    store: State<'_, Store>,
    sup: State<'_, Sup>,
    workspace_id: String,
    session_id: Option<String>,
    path: String,
) -> R<()> {
    let root = inspect_root(&store, &sup, &workspace_id, session_id.as_deref()).await?;
    Ok(tauri::async_runtime::spawn_blocking(move || {
        workspace_inspector::delete_entry(&root, &path)
    })
    .await
    .map_err(|e| orkivo_core::Error::Io(e.to_string()))??)
}

/// Pastes a copied file or folder into a folder, possibly of another workspace.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn copy_workspace_entry(
    store: State<'_, Store>,
    sup: State<'_, Sup>,
    from_workspace_id: String,
    from_session_id: Option<String>,
    from_path: String,
    workspace_id: String,
    session_id: Option<String>,
    parent: String,
) -> R<String> {
    let from_root =
        inspect_root(&store, &sup, &from_workspace_id, from_session_id.as_deref()).await?;
    let root = inspect_root(&store, &sup, &workspace_id, session_id.as_deref()).await?;
    Ok(tauri::async_runtime::spawn_blocking(move || {
        workspace_inspector::copy_entry(&from_root, &from_path, &root, &parent)
    })
    .await
    .map_err(|e| orkivo_core::Error::Io(e.to_string()))??)
}

#[tauri::command]
async fn workspace_has_git(
    store: State<'_, Store>,
    sup: State<'_, Sup>,
    workspace_id: String,
    session_id: Option<String>,
) -> R<bool> {
    let root = inspect_root(&store, &sup, &workspace_id, session_id.as_deref()).await?;
    Ok(workspace_inspector::has_git_worktree(&root).await?)
}

#[tauri::command]
async fn preview_workspace_attachment(
    store: State<'_, Store>,
    sup: State<'_, Sup>,
    workspace_id: String,
    session_id: Option<String>,
    path: String,
) -> R<AttachmentPreview> {
    let root = inspect_root(&store, &sup, &workspace_id, session_id.as_deref()).await?;
    let preview = tauri::async_runtime::spawn_blocking(move || {
        workspace_inspector::preview_attachment(&root, &path)
    })
    .await
    .map_err(|error| orkivo_core::Error::Io(error.to_string()))??;
    Ok(preview)
}

#[tauri::command]
async fn list_workspace_changes(
    store: State<'_, Store>,
    sup: State<'_, Sup>,
    workspace_id: String,
    session_id: Option<String>,
) -> R<Option<Vec<Change>>> {
    let root = inspect_root(&store, &sup, &workspace_id, session_id.as_deref()).await?;
    Ok(workspace_inspector::list_changes(&root).await?)
}

#[tauri::command]
async fn workspace_change_diff(
    store: State<'_, Store>,
    sup: State<'_, Sup>,
    workspace_id: String,
    session_id: Option<String>,
    path: String,
) -> R<String> {
    let root = inspect_root(&store, &sup, &workspace_id, session_id.as_deref()).await?;
    Ok(workspace_inspector::change_diff(&root, &path).await?)
}

#[tauri::command]
async fn list_library(store: State<'_, Store>, kind: LibraryKind) -> R<Vec<LibraryItem>> {
    Ok(store.list_library(kind).await?)
}

#[tauri::command]
async fn save_library(
    store: State<'_, Store>,
    kind: LibraryKind,
    id: Option<String>,
    name: String,
    content: String,
) -> R<LibraryItem> {
    Ok(store
        .save_library(kind, id.as_deref(), &name, &content)
        .await?)
}

#[tauri::command]
async fn delete_library(store: State<'_, Store>, kind: LibraryKind, id: String) -> R<()> {
    Ok(store.delete_library(kind, &id).await?)
}

fn with_commands<Rt: tauri::Runtime>(builder: tauri::Builder<Rt>) -> tauri::Builder<Rt> {
    builder.invoke_handler(tauri::generate_handler![
        updates::check_app_update,
        updates::open_app_releases,
        updates::install_app_update,
        list_accounts,
        add_account,
        remove_account,
        extension_support,
        installed_extensions,
        available_plugins,
        plugin_details,
        change_plugin,
        preview_skill,
        install_skill,
        export_share_package,
        open_share_package,
        import_share_package,
        set_default_account,
        set_account_model,
        list_workspaces,
        list_workspace_files,
        workspace_has_git,
        preview_workspace_attachment,
        create_workspace_entry,
        delete_workspace_entry,
        copy_workspace_entry,
        list_workspace_changes,
        workspace_change_diff,
        workspace_branch,
        start_shell,
        session_cwd,
        session_cd,
        session_branch,
        open_file_preview,
        list_archive_entries,
        open_externally,
        dbhub_list,
        dbhub_preview,
        dbhub_add,
        dbhub_remove,
        dbhub_export,
        dbhub_open_import,
        stop_orphan_shells,
        list_models,
        list_ssh_hosts,
        add_ssh_host,
        remove_ssh_host,
        create_workspace,
        rename_workspace,
        delete_workspace,
        list_providers,
        list_connection_profiles,
        confirm_executable,
        start_session,
        attach_session,
        write_session_input,
        resize_session,
        ack_session_output,
        stop_session,
        list_sessions,
        local_api_usage,
        codex_usage,
        account_usage_snapshots,
        pick_folder,
        set_api_key,
        has_api_key,
        delete_api_key,
        check_api_key,
        list_profiles,
        list_library,
        save_library,
        delete_library,
        list_conversations,
        create_conversation,
        get_conversation,
        pick_attachment,
        preview_attachment,
        reapprove_attachment,
        save_markdown,
        delete_conversation,
        data_folder,
        export_all_history,
        delete_all_data,
        host_status,
        host_start,
        host_stop,
        host_pairing_code,
        host_revoke,
        host_audit,
        set_session_shared,
        shared_sessions,
        remote_pair,
        remote_hosts,
        remote_forget,
        remote_sessions,
        remote_watch,
        remote_unwatch,
        remote_stop,
        send_message,
        cancel_turn
    ])
}

/// Opens the store, marks sessions left over from a previous run as INTERRUPTED and builds
/// the supervisor.
fn init_state(db: &std::path::Path) -> Result<(Store, Sup), orkivo_core::Error> {
    let store = tauri::async_runtime::block_on(async {
        let store = Store::open(db).await?;
        store.reconcile_interrupted().await?;
        store.reconcile_interrupted_turns().await?;
        Ok::<_, orkivo_core::Error>(store)
    })?;
    let rt = tauri::async_runtime::handle().inner().clone();
    let sup = Supervisor::new(store.clone(), rt, Limits::default());
    Ok((store, sup))
}

/// Helper mode for the session-only Claude status line. It handles bounded stdin and stores
/// only the documented rate limit fields. The GUI and provider are never started here.
#[cfg(unix)]
pub fn claude_usage_statusline() -> bool {
    use std::io::Read;
    if !std::env::args_os()
        .nth(1)
        .is_some_and(|arg| arg == usage::CLAUDE_STATUSLINE_ARG)
    {
        return false;
    }
    if let (Some(db), Ok(account)) = (
        std::env::var_os(usage::CLAUDE_USAGE_DB_ENV),
        std::env::var(usage::CLAUDE_USAGE_ACCOUNT_ENV),
    ) {
        let mut input = Vec::new();
        if std::io::stdin()
            .take(65_537)
            .read_to_end(&mut input)
            .is_ok()
            && input.len() <= 65_536
        {
            let _ = tauri::async_runtime::block_on(usage::record_claude_statusline(
                std::path::Path::new(&db),
                &account,
                &input,
            ));
        }
    }
    true
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    with_commands(tauri::Builder::default())
        .manage(PreviewRoots::default())
        .register_uri_scheme_protocol(PREVIEW_SCHEME, |ctx, request| {
            preview_response(
                &ctx.app_handle().state::<PreviewRoots>(),
                request.uri().path(),
            )
        })
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let db = dir.join("orkivo.db");
            let (store, sup) = init_state(&db)?;
            #[cfg(unix)]
            if let Ok(executable) = std::env::current_exe() {
                sup.configure_claude_usage(executable, db);
            }
            app.manage(store);
            app.manage(sup);
            app.manage::<Secrets>(Arc::new(OsKeyring));
            app.manage(HostSecrets(Arc::new(OsSecret(HOST_IDENTITY.into()))));
            app.manage(HostSlot::default());
            app.manage(RemoteWatch::default());
            app.manage::<Api>(Arc::new(anthropic::Client::new(&api_base_url())?));
            app.manage(Turns::default());
            app.manage(tauri::async_runtime::Mutex::new(()));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to build Orkivo")
        .run(|app, event| {
            // Alpha policy: stop all sessions on exit, bounded wait (confirmation is Phase 02).
            if let tauri::RunEvent::Exit = event
                && let Some(turns) = app.try_state::<Turns>()
            {
                turns.cancel_all();
            }
            if let tauri::RunEvent::Exit = event
                && let Some(sup) = app.try_state::<Sup>()
            {
                let pending = sup.shutdown(Duration::from_secs(5));
                if !pending.is_empty() {
                    eprintln!("orkivo: sessions still stopping at exit: {pending:?}");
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

    #[test]
    fn html_preview_serves_only_files_inside_its_root() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("site")).unwrap();
        std::fs::write(
            dir.path().join("site/index.html"),
            "<link href=\"a b.css\">",
        )
        .unwrap();
        std::fs::write(dir.path().join("site/a b.css"), "h1{}").unwrap();
        let roots = PreviewRoots::default();
        let root = dir.path().join("site").to_string_lossy().into_owned();
        roots.0.lock().unwrap().insert("tok".into(), root);
        let ok = preview_response(&roots, "/tok/a%20b.css");
        assert_eq!(ok.status(), 200);
        assert_eq!(ok.headers()["Content-Type"], "text/css; charset=utf-8");
        assert!(
            ok.headers()["Content-Security-Policy"]
                .to_str()
                .unwrap()
                .contains("form-action 'none'")
        );
        assert_eq!(ok.body(), b"h1{}");
        for bad in [
            "/tok/../site/index.html",
            "/tok/%2e%2e/x",
            "/nope/index.html",
            "/tok",
        ] {
            assert_ne!(preview_response(&roots, bad).status(), 200, "{bad}");
        }
        assert_eq!(
            percent_decode(&percent_encode("a b/%.css")).unwrap(),
            "a b/%.css"
        );
    }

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

    /// The JSON event shape is part of the IPC contract (field names must be camelCase).
    #[test]
    fn session_event_json_contract() {
        let ev = serde_json::to_value(JsonEvent::Exit {
            state: "EXITED",
            exit_code: Some(0),
            signal: None,
        })
        .unwrap();
        assert_eq!(
            ev,
            serde_json::json!({"kind": "exit", "state": "EXITED", "exitCode": 0, "signal": null})
        );
        let st = serde_json::to_value(JsonEvent::State { state: "STOPPING" }).unwrap();
        assert_eq!(
            st,
            serde_json::json!({"kind": "state", "state": "STOPPING"})
        );
    }

    #[test]
    fn typed_ipc_request_result_and_error_contract() {
        let tmp = tempfile::tempdir().unwrap();
        let (store, sup) = init_state(&tmp.path().join("t.db")).unwrap();
        let app = with_commands(mock_builder())
            .manage(store)
            .manage(sup)
            .manage::<Secrets>(Arc::new(orkivo_core::secrets::MemoryStore::default()))
            .manage(HostSecrets(Arc::new(
                orkivo_core::secrets::MemoryStore::default(),
            )))
            .manage(HostSlot::default())
            .manage(RemoteWatch::default())
            .manage::<Api>(Arc::new(
                anthropic::Client::new("http://127.0.0.1:9").unwrap(),
            ))
            .manage(Turns::default())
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
        assert_eq!(providers[0]["capabilities"]["ptyLaunch"], "supported");
        assert_eq!(providers[0]["capabilities"]["structuredChat"], "unknown");

        // Workspace without a folder.
        let notes = invoke(
            &wv,
            "create_workspace",
            serde_json::json!({"input": {"name": "Notes", "rootPath": null, "category": null}}),
        )
        .unwrap();
        assert!(notes["rootPath"].is_null());

        let profiles = invoke(&wv, "list_connection_profiles", serde_json::json!({})).unwrap();
        assert_eq!(profiles, serde_json::json!([]));

        // Session commands validate before touching any process.
        let err = invoke(
            &wv,
            "start_session",
            serde_json::json!({"workspaceId": ws["id"], "profileId": "nope", "rows": 24, "cols": 80,
                               "onEvent": "__CHANNEL__:1"}),
        )
        .unwrap_err();
        assert_eq!(err["code"], "NOT_FOUND");
        for (cmd, body) in [
            (
                "ack_session_output",
                serde_json::json!({"id": "nope", "total": 1}),
            ),
            (
                "resize_session",
                serde_json::json!({"id": "nope", "rows": 10, "cols": 10}),
            ),
            (
                "write_session_input",
                serde_json::json!({"id": "nope", "data": "x"}),
            ),
        ] {
            assert_eq!(
                invoke(&wv, cmd, body).unwrap_err()["code"],
                "NOT_FOUND",
                "{cmd}"
            );
        }
        let big = "x".repeat(64 * 1024 + 1);
        let err = invoke(
            &wv,
            "write_session_input",
            serde_json::json!({"id": "nope", "data": big}),
        )
        .unwrap_err();
        assert_eq!(err["code"], "INVALID_INPUT");
        assert_eq!(
            invoke(&wv, "list_sessions", serde_json::json!({})).unwrap(),
            serde_json::json!([])
        );

        // Chat: the key is write-only; history and turn commands validate first.
        let none = serde_json::json!({});

        // Host: off at start, validates the address, nothing to pair or revoke while off.
        let st = invoke(&wv, "host_status", none.clone()).unwrap();
        assert!(st["address"].is_null());
        assert_eq!(st["devices"], serde_json::json!([]));
        for a in ["0.0.0.0:47300", "nonsense", "127.0.0.1:47300"] {
            let err = invoke(&wv, "host_start", serde_json::json!({"address": a})).unwrap_err();
            assert_eq!(err["code"], "INVALID_INPUT", "{a}");
        }
        let err = invoke(
            &wv,
            "host_pairing_code",
            serde_json::json!({"canStop": false}),
        )
        .unwrap_err();
        assert_eq!(err["code"], "NOT_RUNNING");
        let err = invoke(&wv, "host_revoke", serde_json::json!({"id": "nope"})).unwrap_err();
        assert_eq!(err["code"], "NOT_FOUND");
        assert_eq!(
            invoke(&wv, "host_audit", none.clone()).unwrap(),
            serde_json::json!([])
        );
        let err = invoke(
            &wv,
            "set_session_shared",
            serde_json::json!({"id": "nope", "shared": true}),
        )
        .unwrap_err();
        assert_eq!(err["code"], "NOT_FOUND");
        assert_eq!(
            invoke(&wv, "shared_sessions", none.clone()).unwrap(),
            serde_json::json!([])
        );
        assert_eq!(
            invoke(&wv, "remote_hosts", none.clone()).unwrap(),
            serde_json::json!([])
        );
        let err = invoke(&wv, "remote_forget", serde_json::json!({"id": "nope"})).unwrap_err();
        assert_eq!(err["code"], "NOT_FOUND");
        let err = invoke(&wv, "remote_stop", none.clone()).unwrap_err();
        assert_eq!(err["code"], "NOT_RUNNING");
        let bad = serde_json::json!({"address": "100.64.0.1:47300", "fingerprint": "abc", "code": "X", "name": "Me"});
        assert_eq!(
            invoke(&wv, "remote_pair", bad).unwrap_err()["code"],
            "INVALID_INPUT"
        );

        assert_eq!(invoke(&wv, "has_api_key", none.clone()).unwrap(), false);
        let err = invoke(&wv, "set_api_key", serde_json::json!({"key": "has space"})).unwrap_err();
        assert_eq!(err["code"], "INVALID_INPUT");
        let set = invoke(&wv, "set_api_key", serde_json::json!({"key": "sk-test"})).unwrap();
        assert!(set.is_null(), "no command echoes the key");
        assert_eq!(invoke(&wv, "has_api_key", none.clone()).unwrap(), true);
        let conv = invoke(
            &wv,
            "create_conversation",
            serde_json::json!({"workspaceId": ws["id"]}),
        )
        .unwrap();
        assert_eq!(conv["model"], "claude-opus-5-5");
        assert!(conv["profile"].is_null());
        let profiles = invoke(&wv, "list_profiles", none.clone()).unwrap();
        assert_eq!(profiles[0]["id"], "summarize");
        assert!(
            profiles[0].get("system").is_none(),
            "prompts stay in the core"
        );
        let err = invoke(
            &wv,
            "create_conversation",
            serde_json::json!({"workspaceId": ws["id"], "profile": "nope"}),
        )
        .unwrap_err();
        assert_eq!(err["code"], "INVALID_INPUT");
        let detail = invoke(
            &wv,
            "get_conversation",
            serde_json::json!({"id": conv["id"]}),
        )
        .unwrap();
        assert_eq!(detail["messages"], serde_json::json!([]));
        let list = invoke(
            &wv,
            "list_conversations",
            serde_json::json!({"workspaceId": ws["id"]}),
        )
        .unwrap();
        assert_eq!(list.as_array().unwrap().len(), 1);
        let turn = |id: &serde_json::Value| {
            serde_json::json!({
            "turn": {"conversationId": id, "text": "hi", "attachment": null},
            "onEvent": "__CHANNEL__:2"})
        };
        assert_eq!(
            invoke(&wv, "send_message", turn(&"nope".into())).unwrap_err()["code"],
            "NOT_FOUND"
        );
        assert_eq!(
            invoke(
                &wv,
                "cancel_turn",
                serde_json::json!({"conversationId": conv["id"]})
            )
            .unwrap_err()["code"],
            "NOT_RUNNING"
        );
        let err = invoke(
            &wv,
            "preview_attachment",
            serde_json::json!({"path": "rel.txt"}),
        )
        .unwrap_err();
        assert_eq!(err["code"], "INVALID_INPUT");
        let err = invoke(
            &wv,
            "save_markdown",
            serde_json::json!({"conversationId": conv["id"], "messageId": "nope"}),
        )
        .unwrap_err();
        assert_eq!(
            err["code"], "NOT_FOUND",
            "bad input fails before any dialog"
        );
        invoke(&wv, "delete_api_key", none.clone()).unwrap();
        assert_eq!(
            invoke(&wv, "check_api_key", none.clone()).unwrap_err()["code"],
            "NO_API_KEY"
        );
        assert_eq!(
            invoke(&wv, "send_message", turn(&conv["id"])).unwrap_err()["code"],
            "NO_API_KEY"
        );

        // Deletion: one conversation, then everything with a typed confirmation.
        let del = |id: &serde_json::Value| {
            invoke(&wv, "delete_conversation", serde_json::json!({"id": id}))
        };
        del(&conv["id"]).unwrap();
        assert_eq!(del(&conv["id"]).unwrap_err()["code"], "NOT_FOUND");
        assert!(
            invoke(&wv, "data_folder", none.clone())
                .unwrap()
                .is_string()
        );
        invoke(
            &wv,
            "set_api_key",
            serde_json::json!({"key": "sk-ant-test-0000000000000000"}),
        )
        .unwrap();
        let wipe = |c: &str| invoke(&wv, "delete_all_data", serde_json::json!({"confirm": c}));
        assert_eq!(wipe("yes").unwrap_err()["code"], "INVALID_INPUT");
        wipe("DELETE").unwrap();
        assert_eq!(
            invoke(&wv, "list_workspaces", none.clone()).unwrap(),
            serde_json::json!([])
        );
        assert_eq!(invoke(&wv, "has_api_key", none.clone()).unwrap(), false);

        // No generic execution surface exists.
        assert!(invoke(&wv, "start_demo_session", serde_json::json!({})).is_err());
    }
}
