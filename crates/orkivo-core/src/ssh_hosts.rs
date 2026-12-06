//! SSH hosts for remote Spaces (ADR 0018). A remote pane is the system `ssh` client in a PTY,
//! so authentication, host-key checks and `~/.ssh/config` stay with `ssh`; Orkivo stores no secrets.
use crate::accounts::check_name;
use crate::storage::Store;
use crate::{Error, Result};
use serde::Serialize;

#[derive(Debug, Clone, Serialize, sqlx::FromRow, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SshHost {
    pub id: String,
    pub name: String,
    /// `host`, `user@host` or a `~/.ssh/config` alias.
    pub destination: String,
    pub port: Option<i64>,
}

/// `[user@]host`: letters, digits and `._-`, one optional `@`, never a leading `-` (no ssh option injection).
pub fn check_destination(destination: &str) -> Result<&str> {
    let (user, host) = destination.split_once('@').unwrap_or(("", destination));
    let part = |s: &str| {
        s.chars()
            .all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
    };
    let ok = (1..=255).contains(&destination.len())
        && !destination.starts_with('-')
        && !host.is_empty()
        && !host.starts_with('-')
        && part(user)
        && part(host)
        && !(destination.contains('@') && user.is_empty());
    ok.then_some(destination)
        .ok_or_else(|| Error::InvalidInput("SSH destination: host or user@host".into()))
}

impl SshHost {
    /// Argument array for `ssh`; `--` ends options before the destination.
    pub fn argv(&self) -> Vec<String> {
        let mut argv = vec!["ssh".into(), "-t".into()];
        if let Some(port) = self.port {
            argv.extend(["-p".into(), port.to_string()]);
        }
        argv.extend(["--".into(), self.destination.clone()]);
        argv
    }
}

impl Store {
    pub async fn list_ssh_hosts(&self) -> Result<Vec<SshHost>> {
        Ok(sqlx::query_as(
            "SELECT id, name, destination, port FROM ssh_hosts ORDER BY name COLLATE NOCASE",
        )
        .fetch_all(&self.pool)
        .await?)
    }

    pub async fn get_ssh_host(&self, id: &str) -> Result<SshHost> {
        sqlx::query_as("SELECT id, name, destination, port FROM ssh_hosts WHERE id = ?")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?
            .ok_or(Error::NotFound)
    }

    pub async fn add_ssh_host(
        &self,
        name: &str,
        destination: &str,
        port: Option<i64>,
    ) -> Result<SshHost> {
        let name = check_name(name)?;
        let destination = check_destination(destination.trim())?;
        if port.is_some_and(|p| !(1..=65535).contains(&p)) {
            return Err(Error::InvalidInput("port must be 1-65535".into()));
        }
        sqlx::query_as(
            "INSERT INTO ssh_hosts (id, name, destination, port) VALUES (?, ?, ?, ?)
             RETURNING id, name, destination, port",
        )
        .bind(uuid::Uuid::new_v4().to_string())
        .bind(name)
        .bind(destination)
        .bind(port)
        .fetch_one(&self.pool)
        .await
        .map_err(|e| match e {
            sqlx::Error::Database(d) if d.is_unique_violation() => {
                Error::Conflict("a host with this name already exists".into())
            }
            e => e.into(),
        })
    }

    pub async fn remove_ssh_host(&self, id: &str) -> Result<()> {
        let n = sqlx::query("DELETE FROM ssh_hosts WHERE id = ?")
            .bind(id)
            .execute(&self.pool)
            .await?
            .rows_affected();
        if n == 0 { Err(Error::NotFound) } else { Ok(()) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn destinations_cannot_smuggle_ssh_options() {
        for ok in ["vps", "deploy@vps.example.com", "my-alias", "10.0.0.5"] {
            assert!(check_destination(ok).is_ok(), "{ok}");
        }
        for bad in [
            "",
            "-oProxyCommand=x",
            "a@-o",
            "@host",
            "a b",
            "a;b",
            "a@b@c",
            "host:22",
        ] {
            assert!(check_destination(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn argv_ends_options_before_destination() {
        let host = SshHost {
            id: "1".into(),
            name: "vps".into(),
            destination: "me@vps".into(),
            port: Some(2222),
        };
        assert_eq!(host.argv(), ["ssh", "-t", "-p", "2222", "--", "me@vps"]);
    }

    #[tokio::test]
    async fn hosts_round_trip_and_validate() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("h.db")).await.unwrap();
        let host = store.add_ssh_host("vps", "me@vps", Some(22)).await.unwrap();
        assert_eq!(
            store.list_ssh_hosts().await.unwrap(),
            std::slice::from_ref(&host)
        );
        assert!(matches!(
            store.add_ssh_host("VPS", "x", None).await,
            Err(Error::Conflict(_))
        ));
        assert!(store.add_ssh_host("other", "-oX", None).await.is_err());
        assert!(store.add_ssh_host("other", "x", Some(70000)).await.is_err());
        store.remove_ssh_host(&host.id).await.unwrap();
        assert!(matches!(
            store.get_ssh_host(&host.id).await,
            Err(Error::NotFound)
        ));
    }
}
