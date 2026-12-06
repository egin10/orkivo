-- Phase 07 (ADR 0009): Hosts this device is paired with, as a client. The device key is in the
-- OS credential store, never here.
CREATE TABLE remote_hosts (
    id          TEXT PRIMARY KEY NOT NULL,
    address     TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    device_id   TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
