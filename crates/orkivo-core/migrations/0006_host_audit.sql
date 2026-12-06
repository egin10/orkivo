-- Phase 07 (ADR 0009): what happened on the Host. Never session output, keys or codes.
CREATE TABLE host_audit (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    event       TEXT NOT NULL,
    device_id   TEXT,
    device_name TEXT,
    address     TEXT
);
