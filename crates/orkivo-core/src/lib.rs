//! Orkivo core: storage, provider detection and PTY sessions. No Tauri dependency.
pub mod provider;
pub mod pty;
pub mod storage;

use std::fmt;

/// Errors carry a stable machine code; messages never include secrets.
#[derive(Debug)]
pub enum Error {
    InvalidInput(String),
    NotFound,
    Storage(String),
    Io(String),
}

impl Error {
    pub fn code(&self) -> &'static str {
        match self {
            Error::InvalidInput(_) => "INVALID_INPUT",
            Error::NotFound => "NOT_FOUND",
            Error::Storage(_) => "STORAGE",
            Error::Io(_) => "IO",
        }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::InvalidInput(m) | Error::Storage(m) | Error::Io(m) => f.write_str(m),
            Error::NotFound => f.write_str("not found"),
        }
    }
}

impl std::error::Error for Error {}

impl From<sqlx::Error> for Error {
    fn from(e: sqlx::Error) -> Self {
        match e {
            sqlx::Error::RowNotFound => Error::NotFound,
            e => Error::Storage(e.to_string()),
        }
    }
}

impl From<std::io::Error> for Error {
    fn from(e: std::io::Error) -> Self {
        Error::Io(e.to_string())
    }
}

pub type Result<T> = std::result::Result<T, Error>;
