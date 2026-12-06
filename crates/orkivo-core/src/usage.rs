//! Usage from recorded Orkivo API replies and Codex's documented account RPCs.
use crate::{Error, Result, storage::Store};
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct LocalApiUsage {
    pub input_tokens: Option<i64>,
    pub output_tokens: Option<i64>,
    pub tracked_replies: i64,
    pub total_replies: i64,
}

pub async fn local_api_usage(store: &Store) -> Result<LocalApiUsage> {
    Ok(sqlx::query_as(
        "SELECT SUM(m.input_tokens) AS input_tokens, SUM(m.output_tokens) AS output_tokens,
           COUNT(CASE WHEN m.input_tokens IS NOT NULL OR m.output_tokens IS NOT NULL THEN 1 END) AS tracked_replies,
           COUNT(*) AS total_replies
         FROM chat_messages m JOIN conversations c ON c.id = m.conversation_id
         WHERE c.provider = 'anthropicApi' AND m.role = 'assistant'
           AND m.state IN ('COMPLETE', 'CANCELLED', 'FAILED', 'INTERRUPTED', 'REFUSED')",
    )
    .fetch_one(&store.pool)
    .await?)
}

#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodexUsage {
    pub lifetime_tokens: Option<u64>,
    pub daily_tokens: Vec<DailyTokens>,
    pub limits: Vec<UsageLimit>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyTokens {
    pub start_date: String,
    pub tokens: u64,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageLimit {
    pub used_percent: f64,
    pub window_duration_mins: Option<u64>,
    pub resets_at: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageSnapshot {
    pub account_id: String,
    pub data: CodexUsage,
    pub observed_at_ms: i64,
    pub refresh_failed: bool,
}

pub async fn snapshots(store: &Store) -> Result<Vec<UsageSnapshot>> {
    let rows: Vec<(String, String, i64, bool)> = sqlx::query_as(
        "SELECT account_id, payload, observed_at_ms, refresh_failed FROM account_usage_snapshots",
    )
    .fetch_all(&store.pool)
    .await?;
    Ok(rows
        .into_iter()
        .filter_map(|(account_id, payload, observed_at_ms, refresh_failed)| {
            let data = serde_json::from_str(&payload).ok()?;
            Some(UsageSnapshot {
                account_id,
                data,
                observed_at_ms,
                refresh_failed,
            })
        })
        .collect())
}

fn snapshot_query<'a>(
    account_id: &'a str,
    provider: &'a str,
    payload: String,
) -> sqlx::query::Query<'a, sqlx::Sqlite, sqlx::sqlite::SqliteArguments> {
    sqlx::query(
        "INSERT INTO account_usage_snapshots (account_id, payload, observed_at_ms, refresh_failed)
         SELECT id, ?, CAST(unixepoch('subsec') * 1000 AS INTEGER), 0
         FROM accounts WHERE id = ? AND provider_kind = ?
         ON CONFLICT (account_id) DO UPDATE SET payload = excluded.payload,
             observed_at_ms = excluded.observed_at_ms, refresh_failed = 0",
    )
    .bind(payload)
    .bind(account_id)
    .bind(provider)
}

pub async fn refresh_codex(store: &Store, account_id: &str) -> Result<()> {
    match codex_usage(store, account_id).await {
        Ok(usage) => {
            let payload =
                serde_json::to_string(&usage).map_err(|e| Error::Storage(e.to_string()))?;
            snapshot_query(account_id, "codex", payload)
                .execute(&store.pool)
                .await?;
            Ok(())
        }
        Err(error) => {
            if !matches!(error, Error::Conflict(_) | Error::NotFound) {
                sqlx::query("UPDATE account_usage_snapshots SET refresh_failed = 1 WHERE account_id = ?
                             AND account_id IN (SELECT id FROM accounts WHERE provider_kind = 'codex')")
                    .bind(account_id).execute(&store.pool).await?;
            }
            Err(error)
        }
    }
}

#[cfg(unix)]
pub const CLAUDE_STATUSLINE_ARG: &str = "--orkivo-claude-usage-statusline";
#[cfg(unix)]
pub const CLAUDE_USAGE_DB_ENV: &str = "ORKIVO_CLAUDE_USAGE_DB";
#[cfg(unix)]
pub const CLAUDE_USAGE_ACCOUNT_ENV: &str = "ORKIVO_CLAUDE_USAGE_ACCOUNT";

#[cfg(unix)]
pub fn claude_statusline_settings(executable: &std::path::Path) -> Result<String> {
    let path = executable
        .to_str()
        .filter(|_| executable.is_absolute())
        .ok_or_else(|| {
            Error::InvalidInput("Invalid Orkivo executable path for Claude usage.".into())
        })?;
    // Claude runs status line commands in a shell. Only the trusted app path and a fixed
    // argument enter the command, with POSIX single-quote escaping for the entire path.
    let command = format!(
        "'{}' {}",
        path.replace('\'', "'\\''"),
        CLAUDE_STATUSLINE_ARG
    );
    Ok(
        serde_json::json!({"statusLine": {"type": "command", "command": command, "padding": 0}})
            .to_string(),
    )
}

#[cfg(unix)]
fn claude_statusline_usage(input: &[u8]) -> Option<CodexUsage> {
    let value: serde_json::Value = serde_json::from_slice(input).ok()?;
    let limits: Vec<_> = [("five_hour", 300), ("seven_day", 10080)]
        .into_iter()
        .filter_map(|(key, minutes)| {
            let window = value.get("rate_limits")?.get(key)?;
            let percent = window.get("used_percentage")?.as_f64()?;
            (0.0..=100.0).contains(&percent).then(|| UsageLimit {
                used_percent: percent,
                window_duration_mins: Some(minutes),
                resets_at: window["resets_at"].as_u64(),
            })
        })
        .collect();
    (!limits.is_empty()).then_some(CodexUsage {
        limits,
        ..Default::default()
    })
}

#[cfg(unix)]
pub async fn record_claude_statusline(
    db: &std::path::Path,
    account_id: &str,
    input: &[u8],
) -> Result<()> {
    use sqlx::{
        Connection,
        sqlite::{SqliteConnectOptions, SqliteConnection},
    };
    let Some(data) = claude_statusline_usage(input) else {
        return Ok(());
    };
    let mut connection = SqliteConnection::connect_with(
        &SqliteConnectOptions::new()
            .filename(db)
            .foreign_keys(true)
            .busy_timeout(std::time::Duration::from_secs(2)),
    )
    .await?;
    let payload = serde_json::to_string(&data).map_err(|e| Error::Storage(e.to_string()))?;
    snapshot_query(account_id, "claudeCode", payload)
        .execute(&mut connection)
        .await?;
    Ok(())
}

#[cfg(not(target_os = "linux"))]
pub async fn codex_usage(_: &Store, _: &str) -> Result<CodexUsage> {
    Err(Error::InvalidInput(
        "Codex usage refresh is available on Linux.".into(),
    ))
}

#[cfg(target_os = "linux")]
mod codex {
    use super::*;
    use crate::{
        provider::{ProviderKind, recheck_executable},
        pty::kill_session,
        storage::validate_dir,
    };
    use serde_json::{Value, json};
    use std::{path::Path, process::Stdio, time::Duration};
    use tokio::{
        io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
        process::{ChildStdin, Command},
        sync::Mutex,
    };

    static REFRESH: Mutex<()> = Mutex::const_new(());
    const OUTPUT_LIMIT: u64 = 512 * 1024;

    struct SessionCleanup(u32);

    impl Drop for SessionCleanup {
        fn drop(&mut self) {
            kill_session(self.0);
        }
    }

    pub(super) async fn read(store: &Store, account_id: &str) -> Result<CodexUsage> {
        let _refresh = REFRESH
            .try_lock()
            .map_err(|_| Error::Conflict("Another Codex usage refresh is running.".into()))?;
        let home = account_home(store, account_id).await?;
        let results = app_server(
            store,
            Some(&home),
            &["account/rateLimits/read", "account/usage/read"],
        )
        .await
        .map_err(|error| match error {
            Error::Io(message) if message == TIMED_OUT => {
                Error::Io("Codex usage refresh timed out.".into())
            }
            other => other,
        })?;
        let usage = summarize(results[0].as_ref(), results[1].as_ref());
        if usage.limits.is_empty()
            && usage.lifetime_tokens.is_none()
            && usage.daily_tokens.is_empty()
        {
            return Err(Error::Io(
                "Codex usage unavailable for this login or CLI version.".into(),
            ));
        }
        Ok(usage)
    }

    /// Models this Codex login can use, from the app-server `model/list` call (`None`: the provider's own login).
    pub(super) async fn models(store: &Store, account_id: Option<&str>) -> Result<Vec<ModelInfo>> {
        let home = match account_id {
            Some(id) => Some(account_home(store, id).await?),
            None => None,
        };
        let results = app_server(store, home.as_deref(), &["model/list"]).await?;
        let list = results[0]
            .as_ref()
            .and_then(|value| value.get("data")?.as_array())
            .ok_or_else(|| Error::Io("Codex did not return a model list.".into()))?;
        Ok(list
            .iter()
            .filter(|model| !model["hidden"].as_bool().unwrap_or(false))
            .filter_map(|model| {
                let id = model["model"].as_str().or_else(|| model["id"].as_str())?;
                Some(ModelInfo {
                    id: id.into(),
                    display_name: model["displayName"].as_str().unwrap_or(id).into(),
                    is_default: model["isDefault"].as_bool().unwrap_or(false),
                })
            })
            .collect())
    }

    async fn account_home(store: &Store, account_id: &str) -> Result<std::path::PathBuf> {
        let account = store
            .list_accounts()
            .await?
            .into_iter()
            .find(|account| {
                account.id == account_id && account.provider_kind == ProviderKind::Codex.as_str()
            })
            .ok_or(Error::NotFound)?;
        validate_dir(&account.config_dir)
    }

    const TIMED_OUT: &str = "Codex did not answer in time.";

    /// Runs `codex app-server` for one login and returns the result of each method, called in order.
    async fn app_server(
        store: &Store,
        home: Option<&Path>,
        methods: &[&str],
    ) -> Result<Vec<Option<Value>>> {
        let profile = store
            .list_profiles()
            .await?
            .into_iter()
            .find(|profile| profile.provider_kind == ProviderKind::Codex.as_str())
            .ok_or_else(|| {
                Error::InvalidInput("Confirm the Codex executable in Accounts first.".into())
            })?;
        let executable =
            recheck_executable(Path::new(&profile.executable_path), &profile.fingerprint)?;
        let mut command = Command::new(executable.path);
        if let Some(home) = home {
            command.env("CODEX_HOME", home);
        }
        command
            .args(["app-server", "--listen", "stdio://"])
            .env_remove("OPENAI_API_KEY")
            .env_remove("CODEX_API_KEY")
            .env_remove("CODEX_ACCESS_TOKEN")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        // SAFETY: setsid is an async-signal-safe syscall on Linux. The hook does no I/O or allocation.
        unsafe {
            command.pre_exec(|| rustix::process::setsid().map(|_| ()).map_err(Into::into));
        }
        let mut child = command
            .spawn()
            .map_err(|_| Error::Io("Could not start Codex for usage.".into()))?;
        let cleanup = SessionCleanup(
            child
                .id()
                .ok_or_else(|| Error::Io("Codex exited during startup.".into()))?,
        );
        let mut stdin = child.stdin.take().unwrap();
        let stdout = child.stdout.take().unwrap();
        let result = tokio::time::timeout(Duration::from_secs(10), async {
            let mut reader = BufReader::new(stdout.take(OUTPUT_LIMIT));
            let mut line = Vec::new();
            request(
                &mut stdin,
                json!({"id": 1, "method": "initialize", "params": {"clientInfo": {
                    "name": "orkivo", "title": "Orkivo", "version": env!("CARGO_PKG_VERSION")
                }}}),
            )
            .await?;
            response(&mut reader, &mut line, 1)
                .await?
                .ok_or_else(|| Error::Io("Codex refused initialization.".into()))?;
            request(&mut stdin, json!({"method": "initialized", "params": {}})).await?;
            let mut results = Vec::new();
            for (id, method) in (2u64..).zip(methods) {
                request(&mut stdin, json!({"id": id, "method": method})).await?;
                results.push(response(&mut reader, &mut line, id).await?);
            }
            Ok::<_, Error>(results)
        })
        .await;
        drop(stdin);
        drop(cleanup);
        let _ = child.start_kill();
        let _ = tokio::time::timeout(Duration::from_secs(2), child.wait()).await;
        result.map_err(|_| Error::Io(TIMED_OUT.into()))?
    }

    async fn request(input: &mut ChildStdin, message: Value) -> Result<()> {
        let mut bytes = message.to_string().into_bytes();
        bytes.push(b'\n');
        input
            .write_all(&bytes)
            .await
            .map_err(|_| Error::Io("Codex connection closed.".into()))
    }

    async fn response(
        reader: &mut (impl tokio::io::AsyncBufRead + Unpin),
        line: &mut Vec<u8>,
        id: u64,
    ) -> Result<Option<Value>> {
        loop {
            line.clear();
            if reader.read_until(b'\n', line).await.unwrap_or(0) == 0 {
                return Err(Error::Io("Codex did not answer.".into()));
            }
            if let Ok(mut message) = serde_json::from_slice::<Value>(line)
                && message["id"].as_u64() == Some(id)
                && message.get("method").is_none()
            {
                return Ok(message.get_mut("result").map(Value::take));
            }
        }
    }

    fn summarize(limits: Option<&Value>, usage: Option<&Value>) -> CodexUsage {
        let limits = limits.and_then(|value| {
            value
                .pointer("/rateLimitsByLimitId/codex")
                .or_else(|| value.get("rateLimits"))
        });
        let parsed = ["primary", "secondary"]
            .into_iter()
            .filter_map(|window| {
                let limit: UsageLimit =
                    serde_json::from_value(limits?.get(window)?.clone()).ok()?;
                (0.0..=100.0).contains(&limit.used_percent).then_some(limit)
            })
            .collect();
        CodexUsage {
            lifetime_tokens: usage
                .and_then(|value| value.pointer("/summary/lifetimeTokens")?.as_u64()),
            daily_tokens: usage
                .and_then(|value| value.get("dailyUsageBuckets")?.as_array())
                .into_iter()
                .flatten()
                .filter_map(|value| serde_json::from_value(value.clone()).ok())
                .collect(),
            limits: parsed,
        }
    }
}

#[cfg(target_os = "linux")]
pub async fn codex_usage(store: &Store, account_id: &str) -> Result<CodexUsage> {
    codex::read(store, account_id).await
}

/// One model a provider login can use.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelInfo {
    pub id: String,
    pub display_name: String,
    pub is_default: bool,
}

#[cfg(target_os = "linux")]
pub async fn codex_models(store: &Store, account_id: Option<&str>) -> Result<Vec<ModelInfo>> {
    codex::models(store, account_id).await
}

#[cfg(not(target_os = "linux"))]
pub async fn codex_models(_: &Store, _: Option<&str>) -> Result<Vec<ModelInfo>> {
    Err(Error::InvalidInput(
        "Codex model list is available on Linux.".into(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::NewWorkspace;

    #[tokio::test]
    async fn local_api_usage_counts_only_reported_assistant_tokens() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("usage.db")).await.unwrap();
        let workspace = store
            .create_workspace(NewWorkspace {
                name: "Example".into(),
                root_path: None,
                category: None,
            })
            .await
            .unwrap();
        sqlx::query("INSERT INTO conversations (id, workspace_id, provider, model, title, created_at, updated_at) VALUES ('c', ?, 'anthropicApi', 'model', 'title', 'now', 'now')")
            .bind(workspace.id).execute(&store.pool).await.unwrap();
        sqlx::query(
            "INSERT INTO chat_messages (id, conversation_id, seq, role, text, state, input_tokens, output_tokens, created_at)
             VALUES ('m1', 'c', 1, 'assistant', '', 'COMPLETE', 7, 3, 'now'),
                    ('m2', 'c', 2, 'assistant', '', 'CANCELLED', 5, NULL, 'now'),
                    ('m3', 'c', 3, 'assistant', '', 'FAILED', NULL, NULL, 'now'),
                    ('m4', 'c', 4, 'user', '', 'COMPLETE', 999, 999, 'now')",
        ).execute(&store.pool).await.unwrap();
        let data = local_api_usage(&store).await.unwrap();
        assert_eq!((data.input_tokens, data.output_tokens), (Some(12), Some(3)));
        assert_eq!((data.tracked_replies, data.total_replies), (2, 3));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn claude_statusline_caches_only_limits_for_its_account_across_restart() {
        use crate::provider::ProviderKind;
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("usage.db");
        let store = Store::open(&db).await.unwrap();
        let account = store
            .add_account(
                ProviderKind::ClaudeCode,
                "work",
                dir.path().to_str().unwrap(),
            )
            .await
            .unwrap();
        let other = store
            .add_account(
                ProviderKind::ClaudeCode,
                "personal",
                dir.path().to_str().unwrap(),
            )
            .await
            .unwrap();
        let input = br#"{"transcript_path":"private.jsonl","rate_limits":{"five_hour":{"used_percentage":21.5,"resets_at":2000000000},"seven_day":{"used_percentage":-1}}}"#;
        record_claude_statusline(&db, &account.id, input)
            .await
            .unwrap();
        record_claude_statusline(&db, &other.id, b"{}")
            .await
            .unwrap();
        drop(store);
        let store = Store::open(&db).await.unwrap();
        let cached = snapshots(&store).await.unwrap();
        assert_eq!(cached.len(), 1);
        assert_eq!(cached[0].account_id, account.id);
        assert_eq!(cached[0].data.limits.len(), 1);
        assert_eq!(cached[0].data.limits[0].used_percent, 21.5);
        let payload: String = sqlx::query_scalar("SELECT payload FROM account_usage_snapshots")
            .fetch_one(&store.pool)
            .await
            .unwrap();
        assert!(!payload.contains("private.jsonl"));
        store.remove_account(&account.id).await.unwrap();
        assert!(snapshots(&store).await.unwrap().is_empty());
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn codex_refresh_uses_a_named_home_and_only_account_rpcs() {
        use crate::provider::{ProviderKind, verify_executable};
        use std::os::unix::fs::PermissionsExt;

        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("usage.db")).await.unwrap();
        let home = dir.path().join("selected");
        std::fs::create_dir(&home).unwrap();
        let account = store
            .add_account(ProviderKind::Codex, "selected", home.to_str().unwrap())
            .await
            .unwrap();
        let cli = dir.path().join("codex");
        std::fs::write(&cli, r#"#!/bin/sh
[ "$*" = 'app-server --listen stdio://' ] || exit 2
[ "${CODEX_HOME##*/}" = selected ] || exit 3
IFS= read -r request; case "$request" in *'"initialize"'*) ;; *) exit 4;; esac
printf '%s\n' '{"id":1,"result":{}}'
IFS= read -r request; case "$request" in *'"initialized"'*) ;; *) exit 5;; esac
IFS= read -r request; case "$request" in *'"account/rateLimits/read"'*) ;; *) exit 6;; esac
printf '%s\n' '{"id":2,"result":{"rateLimits":{"primary":{"usedPercent":23,"windowDurationMins":300,"resetsAt":2000000000}}}}'
IFS= read -r request; case "$request" in *'"account/usage/read"'*) ;; *) exit 7;; esac
printf '%s\n' '{"id":3,"result":{"summary":{"lifetimeTokens":12345},"dailyUsageBuckets":[{"startDate":"2026-12-06","tokens":150}]}}'
"#).unwrap();
        std::fs::set_permissions(&cli, std::fs::Permissions::from_mode(0o700)).unwrap();
        let trusted = verify_executable(&cli).unwrap();
        store
            .upsert_profile(
                ProviderKind::Codex,
                "Codex CLI",
                cli.to_str().unwrap(),
                &trusted.fingerprint,
            )
            .await
            .unwrap();
        let data = codex_usage(&store, &account.id).await.unwrap();
        assert_eq!(data.lifetime_tokens, Some(12345));
        assert_eq!(data.daily_tokens[0].tokens, 150);
        assert_eq!(data.limits[0].used_percent, 23.0);
        refresh_codex(&store, &account.id).await.unwrap();
        let original = snapshots(&store).await.unwrap().pop().unwrap();
        assert!(!original.refresh_failed);
        std::fs::write(&cli, "#!/bin/sh\nexit 1\n").unwrap();
        assert!(refresh_codex(&store, &account.id).await.is_err());
        let stale = snapshots(&store).await.unwrap().pop().unwrap();
        assert!(stale.refresh_failed);
        assert_eq!(stale.observed_at_ms, original.observed_at_ms);
        assert_eq!(stale.data.lifetime_tokens, Some(12345));
        assert!(matches!(
            codex_usage(&store, "unknown").await,
            Err(Error::NotFound)
        ));
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn codex_models_come_from_model_list_and_skip_hidden() {
        use crate::provider::{ProviderKind, verify_executable};
        use std::os::unix::fs::PermissionsExt;

        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("m.db")).await.unwrap();
        let home = dir.path().join("work");
        std::fs::create_dir(&home).unwrap();
        let account = store
            .add_account(ProviderKind::Codex, "work", home.to_str().unwrap())
            .await
            .unwrap();
        let cli = dir.path().join("codex");
        std::fs::write(&cli, r#"#!/bin/sh
[ "${CODEX_HOME##*/}" = work ] || exit 3
IFS= read -r request
printf '%s\n' '{"id":1,"result":{}}'
IFS= read -r request
IFS= read -r request; case "$request" in *'"model/list"'*) ;; *) exit 6;; esac
printf '%s\n' '{"id":2,"result":{"data":[{"id":"a","model":"m-a","displayName":"Model A","hidden":false,"isDefault":true},{"id":"h","model":"m-h","hidden":true}]}}'
"#).unwrap();
        std::fs::set_permissions(&cli, std::fs::Permissions::from_mode(0o700)).unwrap();
        let trusted = verify_executable(&cli).unwrap();
        store
            .upsert_profile(
                ProviderKind::Codex,
                "Codex CLI",
                cli.to_str().unwrap(),
                &trusted.fingerprint,
            )
            .await
            .unwrap();
        let models = codex_models(&store, Some(&account.id)).await.unwrap();
        assert_eq!(models.len(), 1);
        assert_eq!(models[0].id, "m-a");
        assert_eq!(models[0].display_name, "Model A");
        assert!(models[0].is_default);
    }
}
