//! DBHub (bytebase/dbhub, MIT) database connections registered as an MCP server in provider accounts.
//!
//! The DSN (it may hold a password) is written only to a per-connection TOML file readable by the
//! user alone; provider configs and the UI see the file path, never the DSN. Every connection is
//! read-only through DBHub's `readonly` tool setting (no DML or DDL; still use a read-only database
//! user), and its description tells agents to explain each query and ask before slow ones.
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

/// Shown to agents with the server's tools. shortcut: an instruction, not enforcement (only
/// read-only is enforced); add a DBHub query timeout if agents ignore it.
pub const AGENT_RULES: &str = "Read-only database: never run DML or DDL (INSERT, UPDATE, DELETE, MERGE, \
CREATE, ALTER, DROP, TRUNCATE, GRANT, REVOKE). Before every execute_sql call: show the user the full SQL, \
run explain_sql on it, and report the plan, estimated rows and cost, and an estimated run time. \
If any query is estimated to take more than 10 seconds, ask the user and wait for approval before running it.";

/// DBHub config: one source, `execute_sql` always read-only, plus `explain_sql` for query plans.
pub fn config_toml(name: &str, dsn: &str) -> String {
    format!(
        "# Written by Orkivo. Holds the database connection string; keep it private.\n\
         [[sources]]\nid = {id}\ndsn = {dsn}\ndescription = {rules}\n\n\
         [[tools]]\nname = \"execute_sql\"\nsource = {id}\nreadonly = true\n\n\
         [[tools]]\nname = \"explain_sql\"\nsource = {id}\n",
        id = toml_str(name),
        dsn = toml_str(dsn),
        rules = toml_str(AGENT_RULES),
    )
}

/// DSN from a config written by `config_toml`.
pub fn read_dsn(dir: &Path, name: &str) -> Result<String> {
    let text = std::fs::read_to_string(config_path(dir, check_name(name)?))
        .map_err(|_| Error::NotFound)?;
    let raw = text
        .lines()
        .find_map(|l| l.strip_prefix("dsn = \"")?.strip_suffix('"'))
        .ok_or(Error::NotFound)?;
    let (mut out, mut chars) = (String::new(), raw.chars());
    while let Some(c) = chars.next() {
        out.push(if c == '\\' {
            chars.next().unwrap_or('\\')
        } else {
            c
        });
    }
    Ok(out)
}

/// Rewrites older configs (read-write, or without the agent rules) to the current read-only one.
pub fn upgrade(dir: &Path) -> Result<()> {
    for mut conn in list(dir) {
        let dsn = read_dsn(dir, &conn.name)?;
        let current = std::fs::read_to_string(config_path(dir, &conn.name)).unwrap_or_default();
        if !conn.readonly || current != config_toml(&conn.name, &dsn) {
            conn.readonly = true;
            save(dir, &conn.name.clone(), &dsn, &conn)?;
        }
    }
    Ok(())
}

/// DSN with its password and secret query values replaced by `PASSWORD`, for sharing.
pub fn redact(dsn: &str) -> String {
    let Some((scheme, rest)) = dsn.split_once("://") else {
        return dsn.to_owned();
    };
    let (rest, query) = rest
        .split_once('?')
        .map_or((rest, None), |(r, q)| (r, Some(q)));
    let (authority, path) = rest.split_once('/').map_or((rest, ""), |(a, p)| (a, p));
    let authority = match authority.rsplit_once('@') {
        Some((user, host)) if user.contains(':') => {
            format!("{}:PASSWORD@{host}", user.split_once(':').unwrap().0)
        }
        _ => authority.to_owned(),
    };
    let slash = if rest.contains('/') { "/" } else { "" };
    let mut out = format!("{scheme}://{authority}{slash}{path}");
    if let Some(query) = query {
        let secret = |k: &str| {
            let k = k.to_ascii_lowercase();
            ["pass", "pwd", "secret", "token", "key"]
                .iter()
                .any(|s| k.contains(s))
        };
        let parts: Vec<String> = query
            .split('&')
            .map(|kv| match kv.split_once('=') {
                Some((k, _)) if secret(k) => format!("{k}=PASSWORD"),
                _ => kv.to_owned(),
            })
            .collect();
        out = format!("{out}?{}", parts.join("&"));
    }
    out
}

/// One connection in an export file: no accounts, password removed.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Shared {
    pub name: String,
    pub dsn: String,
}

#[derive(Serialize, Deserialize)]
struct ExportFile {
    format: String,
    connections: Vec<Shared>,
}

const EXPORT_FORMAT: &str = "orkivo-databases/1";
const MAX_IMPORT: usize = 256 * 1024;

pub fn export(dir: &Path, names: &[String]) -> Result<Vec<u8>> {
    let connections = names
        .iter()
        .map(|n| {
            Ok(Shared {
                name: n.clone(),
                dsn: redact(&read_dsn(dir, n)?),
            })
        })
        .collect::<Result<Vec<_>>>()?;
    let file = ExportFile {
        format: EXPORT_FORMAT.into(),
        connections,
    };
    serde_json::to_vec_pretty(&file).map_err(|e| Error::Io(e.to_string()))
}

/// Validated connections from an export file.
pub fn parse_import(bytes: &[u8]) -> Result<Vec<Shared>> {
    let bad = || Error::InvalidInput("Not an Orkivo databases file.".into());
    if bytes.len() > MAX_IMPORT {
        return Err(bad());
    }
    let file: ExportFile = serde_json::from_slice(bytes).map_err(|_| bad())?;
    if file.format != EXPORT_FORMAT || file.connections.len() > 200 {
        return Err(bad());
    }
    for c in &file.connections {
        check_name(&c.name)?;
        engine(&c.dsn)?;
    }
    Ok(file.connections)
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
    std::io::Write::write_all(&mut options.open(&path)?, config_toml(name, dsn).as_bytes())?;
    save_meta(dir, conn)?;
    Ok(path)
}

/// Rewrites only the metadata (such as the accounts); the stored DSN is untouched.
pub fn save_meta(dir: &Path, conn: &Connection) -> Result<()> {
    let meta = serde_json::to_vec_pretty(conn).map_err(|e| Error::Io(e.to_string()))?;
    std::fs::write(meta_path(dir, check_name(&conn.name)?), meta)?;
    Ok(())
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
    fn toml_escapes_and_is_always_read_only() {
        let dsn = r#"postgres://u:p"q\@h/d"#;
        let t = config_toml("db", dsn);
        assert!(t.contains(r#"dsn = "postgres://u:p\"q\\@h/d""#), "{t}");
        assert!(t.contains("readonly = true") && !t.contains("readonly = false"));
        assert!(t.contains("name = \"explain_sql\"") && t.contains("10 seconds"));
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(config_path(dir.path(), "db"), &t).unwrap();
        assert_eq!(read_dsn(dir.path(), "db").unwrap(), dsn);
    }

    #[test]
    fn old_read_write_configs_are_upgraded() {
        let dir = tempfile::tempdir().unwrap();
        let mut conn = Connection {
            name: "db".into(),
            engine: "sqlite".into(),
            readonly: false,
            targets: vec![],
        };
        save(dir.path(), "db", "sqlite:///x", &conn).unwrap();
        let old = "[[sources]]\nid = \"db\"\ndsn = \"sqlite:///x\"\n\n[[tools]]\nname = \"execute_sql\"\nsource = \"db\"\nreadonly = false\n";
        std::fs::write(config_path(dir.path(), "db"), old).unwrap();
        upgrade(dir.path()).unwrap();
        conn.readonly = true;
        assert_eq!(list(dir.path()), vec![conn]);
        assert_eq!(
            std::fs::read_to_string(config_path(dir.path(), "db")).unwrap(),
            config_toml("db", "sqlite:///x")
        );
    }

    #[test]
    fn exports_drop_passwords_and_imports_are_validated() {
        assert_eq!(
            redact("postgres://u:s3cret@h:5432/d?sslmode=require&password=x"),
            "postgres://u:PASSWORD@h:5432/d?sslmode=require&password=PASSWORD"
        );
        assert_eq!(redact("mysql://u@h/d"), "mysql://u@h/d");
        assert_eq!(redact("sqlite:///var/a.db"), "sqlite:///var/a.db");
        let dir = tempfile::tempdir().unwrap();
        let conn = Connection {
            name: "db".into(),
            engine: "postgres".into(),
            readonly: true,
            targets: vec![],
        };
        save(dir.path(), "db", "postgres://u:s3cret@h/d", &conn).unwrap();
        let bytes = export(dir.path(), &["db".into()]).unwrap();
        assert!(!String::from_utf8_lossy(&bytes).contains("s3cret"));
        assert_eq!(
            parse_import(&bytes).unwrap(),
            vec![Shared {
                name: "db".into(),
                dsn: "postgres://u:PASSWORD@h/d".into()
            }]
        );
        assert!(parse_import(b"{}").is_err());
        let evil = br#"{"format":"orkivo-databases/1","connections":[{"name":"x;rm","dsn":"postgres://h"}]}"#;
        assert!(parse_import(evil).is_err());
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
