//! Provider detection spike: locate CLI on PATH and read `--version`.
//! No auth inspection, no config/credential file reads, no inference.
use serde::Serialize;
use std::ffi::OsStr;
use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ProviderKind {
    ClaudeCode,
    Codex,
}

impl ProviderKind {
    pub const ALL: [ProviderKind; 2] = [ProviderKind::ClaudeCode, ProviderKind::Codex];

    pub fn executable(self) -> &'static str {
        match self {
            ProviderKind::ClaudeCode => "claude",
            ProviderKind::Codex => "codex",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", tag = "status")]
pub enum Detection {
    /// `version` is None when the binary exists but `--version` failed or timed out.
    Found {
        path: String,
        version: Option<String>,
    },
    Missing,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderStatus {
    pub kind: ProviderKind,
    pub detection: Detection,
}

const VERSION_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_VERSION_LEN: usize = 200;

/// Searches the given PATH-style value (the process PATH in production, fixtures in tests).
pub fn detect(kind: ProviderKind, search_path: Option<&OsStr>) -> ProviderStatus {
    let cwd = std::env::temp_dir();
    let detection = match which::which_in(kind.executable(), search_path, cwd) {
        Ok(path) => Detection::Found {
            version: read_version(&path),
            path: path.to_string_lossy().into_owned(),
        },
        Err(_) => Detection::Missing,
    };
    ProviderStatus { kind, detection }
}

pub fn detect_all() -> Vec<ProviderStatus> {
    let path = std::env::var_os("PATH");
    ProviderKind::ALL
        .into_iter()
        .map(|k| detect(k, path.as_deref()))
        .collect()
}

fn read_version(exe: &Path) -> Option<String> {
    let mut child = Command::new(exe)
        .arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let deadline = Instant::now() + VERSION_TIMEOUT;
    loop {
        match child.try_wait().ok()? {
            Some(status) if status.success() => break,
            Some(_) => return None,
            None if Instant::now() >= deadline => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
            None => std::thread::sleep(Duration::from_millis(20)),
        }
    }
    let mut out = Vec::new();
    child.stdout.take()?.take(4096).read_to_end(&mut out).ok()?;
    let line = String::from_utf8_lossy(&out)
        .lines()
        .next()?
        .trim()
        .to_owned();
    (!line.is_empty()).then(|| line.chars().take(MAX_VERSION_LEN).collect())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn fake_cli(dir: &Path, name: &str, script: &str) {
        let p = dir.join(name);
        std::fs::write(&p, format!("#!/bin/sh\n{script}\n")).unwrap();
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    #[test]
    fn found_with_version() {
        let tmp = tempfile::tempdir().unwrap();
        fake_cli(tmp.path(), "claude", "echo '9.9.9 (Claude Code)'");
        let s = detect(ProviderKind::ClaudeCode, Some(tmp.path().as_os_str()));
        assert_eq!(
            s.detection,
            Detection::Found {
                path: tmp.path().join("claude").to_string_lossy().into(),
                version: Some("9.9.9 (Claude Code)".into()),
            }
        );
    }

    #[test]
    fn missing() {
        let tmp = tempfile::tempdir().unwrap();
        let s = detect(ProviderKind::Codex, Some(tmp.path().as_os_str()));
        assert_eq!(s.detection, Detection::Missing);
    }

    #[test]
    fn failing_version_is_unknown_not_missing() {
        let tmp = tempfile::tempdir().unwrap();
        fake_cli(tmp.path(), "codex", "exit 3");
        let s = detect(ProviderKind::Codex, Some(tmp.path().as_os_str()));
        assert!(matches!(
            s.detection,
            Detection::Found { version: None, .. }
        ));
    }

    #[test]
    fn non_executable_is_missing() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("codex"), "not executable").unwrap();
        let s = detect(ProviderKind::Codex, Some(tmp.path().as_os_str()));
        assert_eq!(s.detection, Detection::Missing);
    }
}
