-- Phase 07 (ADR 0009): devices paired with this machine's Host. Only a hash of each device key
-- is stored; the key itself lives on the client.
CREATE TABLE host_devices (
    id         TEXT PRIMARY KEY NOT NULL,
    name       TEXT NOT NULL,
    key_hash   TEXT NOT NULL UNIQUE,
    can_stop   INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
