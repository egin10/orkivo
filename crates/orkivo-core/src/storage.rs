//! SQLite storage spike: migrations + workspace CRUD.
use crate::{Error, Result};
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub id: String,
    pub name: String,
    pub root_path: String,
    pub category: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewWorkspace {
    pub name: String,
    pub root_path: String,
    pub category: Option<String>,
}

const MAX_NAME: usize = 100;

#[derive(Clone)]
pub struct Store {
    pool: SqlitePool,
}

impl Store {
    /// Opens (creating if missing) the database file and applies pending migrations.
    pub async fn open(path: &Path) -> Result<Self> {
        let opts = SqliteConnectOptions::new()
            .filename(path)
            .create_if_missing(true)
            .foreign_keys(true);
        let pool = SqlitePoolOptions::new()
            .max_connections(4)
            .connect_with(opts)
            .await?;
        sqlx::migrate!("./migrations")
            .run(&pool)
            .await
            .map_err(|e| Error::Storage(e.to_string()))?;
        Ok(Self { pool })
    }

    pub async fn list_workspaces(&self) -> Result<Vec<Workspace>> {
        Ok(
            sqlx::query_as("SELECT * FROM workspaces ORDER BY updated_at DESC, name")
                .fetch_all(&self.pool)
                .await?,
        )
    }

    pub async fn create_workspace(&self, input: NewWorkspace) -> Result<Workspace> {
        let name = validate_name(&input.name)?;
        let root = validate_dir(&input.root_path)?;
        let id = uuid::Uuid::new_v4().to_string();
        Ok(sqlx::query_as(
            "INSERT INTO workspaces (id, name, root_path, category) VALUES (?, ?, ?, ?) RETURNING *",
        )
        .bind(id)
        .bind(name)
        .bind(root.to_string_lossy().into_owned())
        .bind(input.category)
        .fetch_one(&self.pool)
        .await?)
    }

    pub async fn rename_workspace(&self, id: &str, name: &str) -> Result<Workspace> {
        let name = validate_name(name)?;
        Ok(sqlx::query_as(
            "UPDATE workspaces SET name = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
             WHERE id = ? RETURNING *",
        )
        .bind(name)
        .bind(id)
        .fetch_one(&self.pool)
        .await?)
    }

    /// Removes workspace metadata only. Never touches files under root_path.
    pub async fn delete_workspace(&self, id: &str) -> Result<()> {
        let res = sqlx::query("DELETE FROM workspaces WHERE id = ?")
            .bind(id)
            .execute(&self.pool)
            .await?;
        if res.rows_affected() == 0 {
            return Err(Error::NotFound);
        }
        Ok(())
    }
}

fn validate_name(name: &str) -> Result<&str> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > MAX_NAME || name.chars().any(char::is_control) {
        return Err(Error::InvalidInput(format!(
            "name must be 1-{MAX_NAME} printable characters"
        )));
    }
    Ok(name)
}

/// Directory selection is metadata, not a sandbox; we only check it exists now.
fn validate_dir(path: &str) -> Result<PathBuf> {
    let p = Path::new(path);
    if !p.is_absolute() {
        return Err(Error::InvalidInput("root path must be absolute".into()));
    }
    let canon = p
        .canonicalize()
        .map_err(|_| Error::InvalidInput("root path does not exist".into()))?;
    if !canon.is_dir() {
        return Err(Error::InvalidInput("root path is not a directory".into()));
    }
    Ok(canon)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn migration_and_crud_roundtrip() {
        let tmp = tempfile::tempdir().unwrap();
        let folder = tmp.path().join("project");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(folder.join("keep.txt"), "user data").unwrap();
        let store = Store::open(&tmp.path().join("t.db")).await.unwrap();

        let ws = store
            .create_workspace(NewWorkspace {
                name: "  Demo ".into(),
                root_path: folder.to_string_lossy().into(),
                category: None,
            })
            .await
            .unwrap();
        assert_eq!(ws.name, "Demo");
        assert_eq!(store.list_workspaces().await.unwrap(), vec![ws.clone()]);

        let renamed = store.rename_workspace(&ws.id, "Renamed").await.unwrap();
        assert_eq!(renamed.name, "Renamed");

        store.delete_workspace(&ws.id).await.unwrap();
        assert!(store.list_workspaces().await.unwrap().is_empty());
        assert!(matches!(
            store.delete_workspace(&ws.id).await,
            Err(Error::NotFound)
        ));
        // FR-02: deleting a workspace never deletes user files.
        assert!(folder.join("keep.txt").exists());

        // Reopen: migrations are idempotent and data persists on disk.
        drop(store);
        Store::open(&tmp.path().join("t.db")).await.unwrap();
    }

    #[tokio::test]
    async fn rejects_invalid_input() {
        let tmp = tempfile::tempdir().unwrap();
        let store = Store::open(&tmp.path().join("t.db")).await.unwrap();
        let bad = |name: &str, root: &str| NewWorkspace {
            name: name.into(),
            root_path: root.into(),
            category: None,
        };
        let dir = tmp.path().to_string_lossy().into_owned();
        for input in [
            bad("", &dir),
            bad(&"x".repeat(101), &dir),
            bad("a\u{7}b", &dir),
            bad("ok", "relative/path"),
            bad("ok", &format!("{dir}/missing")),
            bad("ok", &format!("{dir}/t.db")),
        ] {
            let err = store.create_workspace(input).await.unwrap_err();
            assert_eq!(err.code(), "INVALID_INPUT", "{err}");
        }
        assert!(matches!(
            store.rename_workspace("nope", "x").await,
            Err(Error::NotFound)
        ));
    }
}
