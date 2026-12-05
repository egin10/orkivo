-- Phase 00 spike schema; full data model is subject to Phase 01 review (docs/ARCHITECTURE.md).
CREATE TABLE workspaces (
    id         TEXT PRIMARY KEY NOT NULL,
    name       TEXT NOT NULL,
    root_path  TEXT NOT NULL,
    category   TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_workspaces_updated_at ON workspaces (updated_at);
