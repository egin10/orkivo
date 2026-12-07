//! DBHub (bytebase/dbhub, MIT) database connections registered as an MCP server in provider accounts.
//!
//! The DSN (it may hold a password) is written only to a per-connection TOML file readable by the
//! user alone; provider configs and the UI see the file path, never the DSN. Read-only is the default
//! and is enforced by DBHub's `readonly` tool setting (a guardrail: use a read-only database user).
//! Registration goes through the provider's own `mcp add` / `mcp remove` commands (ADR 0019).

use crate::inventory::run_cli;
use crate::provider::ProviderKind;
use crate::storage::Store;
use crate::{Error, Result};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// npm package run by `npx`. shortcut: follows DBHub's latest release; pin a reviewed version once releases are vetted.
pub const PACKAGE: &str = "@bytebase/dbhub@latest";
const ENGINES: &[&str] = &[
    "postgres",
    "postgresql",
    "mysql",
    "mariadb",
    "sqlserver",
    "sqlite",
];
const TIMEOUT: Duration = Duration::from_secs(60);

/// Saved next to the TOML file; holds no secret.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Connection {
    pub name: String,
    pub engine: String,
    pub readonly: bool,
    /// Accounts the server was registered in: (provider, account id or None for the default login).
    pub targets: Vec<Target>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    pub provider: ProviderKind,
    pub account_id: Option<String>,
}

/// MCP server name: lowercase letters, digits and dashes, starting with a letter.
pub fn check_name(name: &str) -> Result<&str> {
    let ok = (1..=40).contains(&name.len())
        && name.starts_with(|c: char| c.is_ascii_lowercase())
        && name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    ok.then_some(name).ok_or_else(|| {
        Error::InvalidInput(
            "name: lowercase letters, digits and dashes, starting with a letter".into(),
        )
    })
}

/// Engine from a DSN such as `postgres://user:pass@host:5432/db`; only DBHub's engines.
pub fn engine(dsn: &str) -> Result<String> {
    let scheme = dsn.split_once("://").map(|(s, _)| s.to_ascii_lowercase());
    match scheme {
        Some(s)
            if ENGINES.contains(&s.as_str())
                && !dsn.contains(['\n', '\r'])
                && dsn.len() <= 2000 =>
        {
            Ok(s)
        }
        _ => Err(Error::InvalidInput(format!(
            "DSN must start with one of: {}",
            ENGINES
                .iter()
                .map(|e| format!("{e}://"))
                .collect::<Vec<_>>()
                .join(", ")
        ))),
    }
}

/// TOML basic string with `"` and `\` escaped (newlines are rejected by `engine`).
fn toml_str(value: &str) -> String {
    format!("\"{}\"", value.replace('\\', "\\\\").replace('"', "\\\""))
}

pub fn config_toml(name: &str, dsn: &str, readonly: bool) -> String {
    format!(
        "# Written by Orkivo. Holds the database connection string; keep it private.\n\
         [[sources]]\nid = {id}\ndsn = {dsn}\n\n\
         [[tools]]\nname = \"execute_sql\"\nsource = {id}\nreadonly = {readonly}\n",
        id = toml_str(name),
        dsn = toml_str(dsn),
    )
}

pub fn config_path(dir: &Path, name: &str) -> PathBuf {
    dir.join(format!("{name}.toml"))
}

fn meta_path(dir: &Path, name: &str) -> PathBuf {
    dir.join(format!("{name}.json"))
}

/// Provider CLI arguments that register the server for the account (user scope).
pub fn add_args(kind: ProviderKind, name: &str, config: &Path) -> Vec<String> {
    let server = [
        "npx",
        "-y",
        PACKAGE,
        "--transport",
        "stdio",
        "--config",
        &config.to_string_lossy(),
    ]
    .map(str::to_owned);
    let head: &[&str] = match kind {
        ProviderKind::ClaudeCode => &[
            "mcp",
            "add",
            "--scope",
            "user",
            "--transport",
            "stdio",
            name,
            "--",
        ],
        ProviderKind::Codex => &["mcp", "add", name, "--"],
    };
    head.iter().map(|s| (*s).to_owned()).chain(server).collect()
}

pub fn remove_args(kind: ProviderKind, name: &str) -> Vec<String> {
    let args: &[&str] = match kind {
        ProviderKind::ClaudeCode => &["mcp", "remove", "--scope", "user", name],
        ProviderKind::Codex => &["mcp", "remove", name],
    };
    args.iter().map(|s| (*s).to_owned()).collect()
}

/// Writes the TOML (owner-only on Unix) and the metadata file.
pub fn save(dir: &Path, name: &str, dsn: &str, conn: &Connection) -> Result<PathBuf> {
    std::fs::create_dir_all(dir)?;
    let path = config_path(dir, name);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    std::io::Write::write_all(
        &mut options.open(&path)?,
        config_toml(name, dsn, conn.readonly).as_bytes(),
    )?;
    let meta = serde_json::to_vec_pretty(conn).map_err(|e| Error::Io(e.to_string()))?;
    std::fs::write(meta_path(dir, name), meta)?;
    Ok(path)
}

pub fn list(dir: &Path) -> Vec<Connection> {
    let mut out: Vec<Connection> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
        .filter_map(|e| serde_json::from_slice(&std::fs::read(e.path()).ok()?).ok())
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

pub fn get(dir: &Path, name: &str) -> Result<Connection> {
    let bytes = std::fs::read(meta_path(dir, check_name(name)?)).map_err(|_| Error::NotFound)?;
    serde_json::from_slice(&bytes).map_err(|e| Error::Io(e.to_string()))
}

pub fn delete_files(dir: &Path, name: &str) -> Result<()> {
    for path in [config_path(dir, name), meta_path(dir, name)] {
        match std::fs::remove_file(path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
            _ => {}
        }
    }
    Ok(())
}

/// Runs `mcp add` / `mcp remove` in one account through the confirmed provider executable.
pub async fn run(
    store: &Store,
    kind: ProviderKind,
    home: Option<&str>,
    args: &[String],
) -> Result<()> {
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    run_cli(store, kind, home, &args, 64 * 1024, TIMEOUT)
        .await
        .map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_dsns_are_validated() {
        assert!(check_name("prod-db2").is_ok());
        for bad in ["", "-x", "Prod", "a b", "a;b", "1db"] {
            assert!(check_name(bad).is_err(), "{bad}");
        }
        assert_eq!(engine("postgres://u:p@h:5432/db").unwrap(), "postgres");
        assert_eq!(engine("sqlite:///var/db.sqlite").unwrap(), "sqlite");
        for bad in ["http://x", "postgres", "postgres://a\nb", "--dsn=x"] {
            assert!(engine(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn toml_escapes_and_defaults_to_the_readonly_flag_given() {
        let t = config_toml("db", r#"postgres://u:p"q\@h/d"#, true);
        assert!(t.contains(r#"dsn = "postgres://u:p\"q\\@h/d""#), "{t}");
        assert!(t.contains("readonly = true"));
        assert!(config_toml("db", "sqlite:///x", false).contains("readonly = false"));
    }

    #[test]
    fn args_keep_the_dsn_out_and_name_before_the_separator() {
        let p = Path::new("/data/dbhub/db.toml");
        let claude = add_args(ProviderKind::ClaudeCode, "db", p);
        assert_eq!(
            &claude[..8],
            [
                "mcp",
                "add",
                "--scope",
                "user",
                "--transport",
                "stdio",
                "db",
                "--"
            ]
        );
        assert_eq!(claude.last().unwrap(), "/data/dbhub/db.toml");
        let codex = add_args(ProviderKind::Codex, "db", p);
        assert_eq!(&codex[..4], ["mcp", "add", "db", "--"]);
        assert_eq!(
            remove_args(ProviderKind::Codex, "db"),
            ["mcp", "remove", "db"]
        );
    }

    #[test]
    fn save_writes_a_private_config_and_lists_metadata_without_the_dsn() {
        let dir = tempfile::tempdir().unwrap();
        let conn = Connection {
            name: "db".into(),
            engine: "postgres".into(),
            readonly: true,
            targets: vec![],
        };
        let path = save(dir.path(), "db", "postgres://u:secret@h/d", &conn).unwrap();
        assert!(path.is_file());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        assert_eq!(list(dir.path()), vec![conn.clone()]);
        assert!(
            !std::fs::read_to_string(meta_path(dir.path(), "db"))
                .unwrap()
                .contains("secret")
        );
        delete_files(dir.path(), "db").unwrap();
        assert!(list(dir.path()).is_empty());
    }
}
