//! Orkivo core: storage, providers (detection, capabilities, executable trust), PTY and the
//! session supervisor. No Tauri dependency.
pub mod provider;
pub mod pty;
pub mod session;
pub mod storage;

use std::fmt;

/// Errors carry a stable machine code; messages never include secrets.
#[derive(Debug)]
pub enum Error {
    InvalidInput(String),
    NotFound,
    Conflict(String),
    ExecutableUntrusted(String),
    ExecutableChanged,
    InputBusy,
    NotRunning,
    Storage(String),
    Io(String),
}

impl Error {
    pub fn code(&self) -> &'static str {
        match self {
            Error::InvalidInput(_) => "INVALID_INPUT",
            Error::NotFound => "NOT_FOUND",
            Error::Conflict(_) => "CONFLICT",
            Error::ExecutableUntrusted(_) => "EXECUTABLE_UNTRUSTED",
            Error::ExecutableChanged => "EXECUTABLE_CHANGED",
            Error::InputBusy => "INPUT_BUSY",
            Error::NotRunning => "NOT_RUNNING",
            Error::Storage(_) => "STORAGE",
            Error::Io(_) => "IO",
        }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::InvalidInput(m)
            | Error::Conflict(m)
            | Error::ExecutableUntrusted(m)
            | Error::Storage(m)
            | Error::Io(m) => f.write_str(m),
            Error::NotFound => f.write_str("not found"),
            Error::ExecutableChanged => {
                f.write_str("executable changed since it was confirmed; confirm it again")
            }
            Error::InputBusy => f.write_str("session input queue is full"),
            Error::NotRunning => f.write_str("session is not running"),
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
