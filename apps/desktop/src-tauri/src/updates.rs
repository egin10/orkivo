use crate::ChatRuns;
use crate::{IpcError, R, Sup};
use semver::Version;
use serde::{Deserialize, Serialize};
use std::time::Duration;
use tauri::{AppHandle, Runtime, State};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::UpdaterExt;

const RELEASES: &str = "https://github.com/egin10/orkivo/releases";
const RELEASE_API: &str = "https://api.github.com/repos/egin10/orkivo/releases/latest";
const MAX_RELEASE_BYTES: usize = 512 * 1024;

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ReleaseInfo {
    version: String,
    can_install: bool,
}

fn failed(message: impl ToString) -> IpcError {
    IpcError {
        code: "UPDATE_FAILED",
        message: message.to_string(),
    }
}

fn supports_install<Rt: Runtime>(app: &AppHandle<Rt>) -> bool {
    cfg!(target_os = "linux")
        && std::env::var_os("APPIMAGE").is_some()
        && app
            .config()
            .plugins
            .0
            .get("updater")
            .and_then(|config| config.get("pubkey"))
            .and_then(|key| key.as_str())
            .is_some_and(|key| !key.trim().is_empty())
}

#[tauri::command]
pub(crate) async fn check_app_update<Rt: Runtime>(app: AppHandle<Rt>) -> R<Option<ReleaseInfo>> {
    let mut response = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .user_agent(concat!("Orkivo/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(failed)?
        .get(RELEASE_API)
        .send()
        .await
        .map_err(failed)?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Err(failed("No public Orkivo release is available."));
    }
    response = response.error_for_status().map_err(failed)?;
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(failed)? {
        if body.len() + chunk.len() > MAX_RELEASE_BYTES {
            return Err(failed("Orkivo release metadata exceeded the size limit."));
        }
        body.extend_from_slice(&chunk);
    }
    let release: Release = serde_json::from_slice(&body).map_err(failed)?;
    let version = Version::parse(release.tag_name.trim_start_matches('v')).map_err(failed)?;
    if !version.pre.is_empty() || !version.cmp_precedence(&app.package_info().version).is_gt() {
        return Ok(None);
    }
    Ok(Some(ReleaseInfo {
        version: version.to_string(),
        can_install: supports_install(&app)
            && release
                .assets
                .iter()
                .any(|asset| asset.name == "latest.json"),
    }))
}

#[tauri::command]
pub(crate) fn open_app_releases<Rt: Runtime>(app: AppHandle<Rt>) -> R<()> {
    app.opener()
        .open_url(RELEASES, None::<&str>)
        .map_err(failed)
}

fn require_idle(sup: &Sup, turns: &ChatRuns) -> R<()> {
    if !sup.active_ids().is_empty() || !turns.is_idle() {
        return Err(failed(
            "Stop active sessions and chat replies before updating Orkivo.",
        ));
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn install_app_update<Rt: Runtime>(
    app: AppHandle<Rt>,
    sup: State<'_, Sup>,
    turns: State<'_, ChatRuns>,
    install_lock: State<'_, tauri::async_runtime::Mutex<()>>,
    version: String,
) -> R<()> {
    let _install = install_lock
        .try_lock()
        .map_err(|_| failed("An Orkivo update is already running."))?;
    require_idle(&sup, &turns)?;
    if !supports_install(&app) {
        return Err(failed("Install the latest package from Orkivo Releases."));
    }
    let expected = Version::parse(&version).map_err(failed)?;
    if !expected.pre.is_empty() || !expected.cmp_precedence(&app.package_info().version).is_gt() {
        return Err(failed("Select a newer stable Orkivo release."));
    }
    let updater = app
        .updater_builder()
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(failed)?;
    let update = updater
        .check()
        .await
        .map_err(failed)?
        .filter(|update| update.version == expected.to_string())
        .ok_or_else(|| failed("The available version changed. Check for updates again."))?;
    if update.download_url.scheme() != "https" {
        return Err(failed("The update package must be served over HTTPS."));
    }
    let package = update.download(|_, _| {}, || {}).await.map_err(failed)?;
    require_idle(&sup, &turns)?;
    update.install(package).map_err(failed)
}
