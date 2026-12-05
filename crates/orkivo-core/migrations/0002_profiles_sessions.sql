-- Phase 01: workspaces may exist without a folder; connection profiles and session metadata.
-- SQLite cannot drop NOT NULL in place, so the table is rebuilt (sqlx runs this in one transaction).
CREATE TABLE workspaces_new (
    id         TEXT PRIMARY KEY NOT NULL,
    name       TEXT NOT NULL,
    root_path  TEXT,
    category   TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
INSERT INTO workspaces_new (id, name, root_path, category, created_at, updated_at)
    SELECT id, name, root_path, category, created_at, updated_at FROM workspaces;
DROP TABLE workspaces;
ALTER TABLE workspaces_new RENAME TO workspaces;
CREATE INDEX idx_workspaces_updated_at ON workspaces (updated_at);

-- One active profile per provider for now (ROADMAP Phase 02). No secrets are stored here.
CREATE TABLE connection_profiles (
    id              TEXT PRIMARY KEY NOT NULL,
    provider_kind   TEXT NOT NULL UNIQUE CHECK (provider_kind IN ('claudeCode', 'codex')),
    label           TEXT NOT NULL,
    executable_path TEXT NOT NULL,
    fingerprint     TEXT NOT NULL,
    created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE agent_sessions (
    id                    TEXT PRIMARY KEY NOT NULL,
    workspace_id          TEXT NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    connection_profile_id TEXT NOT NULL REFERENCES connection_profiles (id),
    state                 TEXT NOT NULL CHECK (state IN
        ('CREATED', 'STARTING', 'RUNNING', 'STOPPING', 'EXITED', 'FAILED', 'INTERRUPTED')),
    started_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    ended_at              TEXT,
    exit_code             INTEGER
);
CREATE INDEX idx_agent_sessions_workspace ON agent_sessions (workspace_id, started_at);
CREATE INDEX idx_agent_sessions_state ON agent_sessions (state);
