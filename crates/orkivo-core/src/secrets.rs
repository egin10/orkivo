//! API key storage in the OS credential store (Secret Service, Keychain, Credential Manager).
//! There is deliberately no file or environment fallback (docs/ARCHITECTURE.md).
use crate::{Error, Result};
use std::sync::Mutex;

const SERVICE: &str = "dev.orkivo.desktop";
const ACCOUNT: &str = "anthropic-api-key";
/// The Host's TLS key and certificate (ADR 0009).
pub const HOST_IDENTITY: &str = "host-tls-identity";
const MAX_KEY: usize = 512;

pub trait SecretStore: Send + Sync {
    fn get(&self) -> Result<Option<String>>;
    fn set(&self, key: &str) -> Result<()>;
    fn delete(&self) -> Result<()>;
}

pub struct OsKeyring;

fn entry() -> Result<keyring::Entry> {
    keyring::Entry::new(SERVICE, ACCOUNT).map_err(store_err)
}

/// Another Orkivo secret in the OS credential store, by account name (`HOST_IDENTITY`).
/// Values are written as given: the caller validates them.
pub struct OsSecret(pub &'static str);

impl SecretStore for OsSecret {
    fn get(&self) -> Result<Option<String>> {
        match keyring::Entry::new(SERVICE, self.0)
            .map_err(store_err)?
            .get_password()
        {
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(store_err(e)),
        }
    }

    fn set(&self, value: &str) -> Result<()> {
        keyring::Entry::new(SERVICE, self.0)
            .map_err(store_err)?
            .set_password(value)
            .map_err(store_err)
    }

    fn delete(&self) -> Result<()> {
        match keyring::Entry::new(SERVICE, self.0)
            .map_err(store_err)?
            .delete_credential()
        {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(store_err(e)),
        }
    }
}

/// Never format the keyring error itself: `BadEncoding` would carry the secret's bytes.
fn store_err(e: keyring::Error) -> Error {
    let reason = match e {
        keyring::Error::NoStorageAccess(_) => "access was refused or the store is locked",
        keyring::Error::NoDefaultStore => "no credential store is available on this system",
        keyring::Error::PlatformFailure(_) => "the credential store reported a failure",
        _ => "the stored credential could not be used",
    };
    Error::CredentialStore(format!("OS credential store: {reason}"))
}

impl SecretStore for OsKeyring {
    fn get(&self) -> Result<Option<String>> {
        match entry()?.get_password() {
            Ok(k) => Ok(Some(k)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(store_err(e)),
        }
    }

    fn set(&self, key: &str) -> Result<()> {
        entry()?.set_password(validate_key(key)?).map_err(store_err)
    }

    fn delete(&self) -> Result<()> {
        match entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(store_err(e)),
        }
    }
}

/// Shape check only: the provider decides whether the key is valid.
pub fn validate_key(key: &str) -> Result<&str> {
    let key = key.trim();
    if key.is_empty() || key.len() > MAX_KEY || !key.chars().all(|c| c.is_ascii_graphic()) {
        return Err(Error::InvalidInput(
            "API key must be 1-512 printable ASCII characters without spaces".into(),
        ));
    }
    Ok(key)
}

/// In-memory store for tests.
#[derive(Default)]
pub struct MemoryStore(pub Mutex<Option<String>>);

impl SecretStore for MemoryStore {
    fn get(&self) -> Result<Option<String>> {
        Ok(self.0.lock().unwrap().clone())
    }
    fn set(&self, key: &str) -> Result<()> {
        *self.0.lock().unwrap() = Some(validate_key(key)?.to_owned());
        Ok(())
    }
    fn delete(&self) -> Result<()> {
        *self.0.lock().unwrap() = None;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn key_shape_is_validated_and_trimmed() {
        let s = MemoryStore::default();
        assert!(s.set("").is_err());
        assert!(s.set("has space").is_err());
        assert!(s.set(&"k".repeat(513)).is_err());
        s.set("  sk-test-123 \n").unwrap();
        assert_eq!(s.get().unwrap().as_deref(), Some("sk-test-123"));
        s.delete().unwrap();
        assert_eq!(s.get().unwrap(), None);
    }
}
