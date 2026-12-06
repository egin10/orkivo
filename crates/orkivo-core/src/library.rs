//! Local agent instructions, reusable skills and reviewable plugin configuration.
use crate::{Error, Result, storage::Store};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LibraryKind {
    Agent,
    Skill,
    Plugin,
}

impl LibraryKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Agent => "agent",
            Self::Skill => "skill",
            Self::Plugin => "plugin",
        }
    }
}

#[derive(Serialize, sqlx::FromRow)]
pub struct LibraryItem {
    pub id: String,
    pub name: String,
    pub content: String,
}

#[derive(Deserialize, Serialize)]
#[serde(untagged)]
enum PluginConfig {
    Stdio(StdioConfig),
    Remote(RemoteConfig),
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct StdioConfig {
    command: String,
    #[serde(default)]
    args: Vec<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct RemoteConfig {
    url: String,
}

fn plugin_config(content: &str) -> Result<String> {
    let config: PluginConfig = serde_json::from_str(content).map_err(|_| {
        Error::InvalidInput("Use a JSON configuration with command and optional args, or a URL. Add credentials in the provider's own configuration.".into())
    })?;
    let valid = match &config {
        PluginConfig::Stdio(c) => {
            !c.command.trim().is_empty()
                && c.command.len() <= 1024
                && !c.command.chars().any(char::is_control)
                && c.args.len() <= 64
                && !c.args.iter().any(|arg| arg.contains('\0'))
        }
        PluginConfig::Remote(c) => reqwest::Url::parse(&c.url).is_ok_and(|url| {
            matches!(url.scheme(), "http" | "https")
                && url.host_str().is_some()
                && url.username().is_empty()
                && url.password().is_none()
                && url.query().is_none()
                && url.fragment().is_none()
        }),
    };
    if !valid {
        return Err(Error::InvalidInput("Invalid plugin command or URL.".into()));
    }
    serde_json::to_string_pretty(&config).map_err(|error| Error::InvalidInput(error.to_string()))
}

impl Store {
    pub async fn list_library(&self, kind: LibraryKind) -> Result<Vec<LibraryItem>> {
        Ok(sqlx::query_as("SELECT id, name, content FROM library_items WHERE kind = ? ORDER BY name COLLATE NOCASE")
            .bind(kind.as_str()).fetch_all(&self.pool).await?)
    }

    pub(crate) async fn get_library(&self, kind: LibraryKind, id: &str) -> Result<LibraryItem> {
        Ok(
            sqlx::query_as("SELECT id, name, content FROM library_items WHERE kind = ? AND id = ?")
                .bind(kind.as_str())
                .bind(id)
                .fetch_one(&self.pool)
                .await?,
        )
    }

    pub async fn save_library(
        &self,
        kind: LibraryKind,
        id: Option<&str>,
        name: &str,
        content: &str,
    ) -> Result<LibraryItem> {
        let name = name.trim();
        let content = content.trim();
        if name.is_empty() || name.chars().count() > 80 || name.chars().any(char::is_control) {
            return Err(Error::InvalidInput(
                "Enter a name of 1–80 characters.".into(),
            ));
        }
        if content.is_empty() || content.len() > 16 * 1024 || content.contains('\0') {
            return Err(Error::InvalidInput(
                "Content must be nonempty and at most 16 KiB.".into(),
            ));
        }
        let normalized;
        let content = if matches!(kind, LibraryKind::Plugin) {
            normalized = plugin_config(content)?;
            &normalized
        } else {
            content
        };
        let saved = if let Some(id) = id {
            sqlx::query_as("UPDATE library_items SET name = ?, content = ? WHERE id = ? AND kind = ? RETURNING id, name, content")
                .bind(name).bind(content).bind(id).bind(kind.as_str()).fetch_one(&self.pool).await
        } else {
            sqlx::query_as("INSERT INTO library_items (id, kind, name, content) VALUES (?, ?, ?, ?) RETURNING id, name, content")
                .bind(uuid::Uuid::new_v4().to_string()).bind(kind.as_str()).bind(name).bind(content).fetch_one(&self.pool).await
        };
        match saved {
            Err(sqlx::Error::Database(error)) if error.is_unique_violation() => {
                Err(Error::Conflict("This name is already in use.".into()))
            }
            result => Ok(result?),
        }
    }

    pub async fn delete_library(&self, kind: LibraryKind, id: &str) -> Result<()> {
        let deleted = sqlx::query("DELETE FROM library_items WHERE id = ? AND kind = ?")
            .bind(id)
            .bind(kind.as_str())
            .execute(&self.pool)
            .await?;
        if deleted.rows_affected() == 0 {
            return Err(Error::NotFound);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn library_validates_plugins_and_keeps_kinds_separate() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("library.db");
        let store = Store::open(&path).await.unwrap();
        let agent = store
            .save_library(LibraryKind::Agent, None, "Reviewer", "Review claims.")
            .await
            .unwrap();
        let plugin = store
            .save_library(
                LibraryKind::Plugin,
                None,
                "Reviewer",
                r#"{"command":"example-mcp","args":["--stdio"]}"#,
            )
            .await
            .unwrap();
        assert!(
            store
                .get_library(LibraryKind::Plugin, &agent.id)
                .await
                .is_err()
        );
        assert!(
            store
                .save_library(
                    LibraryKind::Plugin,
                    None,
                    "Invalid",
                    r#"{"url":"https://example.test/mcp?token=secret"}"#,
                )
                .await
                .is_err()
        );
        assert!(
            store
                .save_library(
                    LibraryKind::Plugin,
                    None,
                    "Invalid",
                    r#"{"command":"tool","env":{"TOKEN":"secret"}}"#,
                )
                .await
                .is_err()
        );
        let reopened = Store::open(&path).await.unwrap();
        assert_eq!(
            reopened.list_library(LibraryKind::Plugin).await.unwrap()[0].id,
            plugin.id
        );
        reopened.delete_all().await.unwrap();
        assert!(
            store
                .list_library(LibraryKind::Agent)
                .await
                .unwrap()
                .is_empty()
        );
        assert!(
            store
                .list_library(LibraryKind::Plugin)
                .await
                .unwrap()
                .is_empty()
        );
    }
}
