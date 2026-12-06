-- ADR 0010/0013: named Claude Code logins. Each row points at a CLAUDE_CONFIG_DIR folder that
-- holds the provider's own login; Orkivo stores only this metadata, never credentials.
CREATE TABLE accounts (
    id            TEXT PRIMARY KEY NOT NULL,
    provider_kind TEXT NOT NULL DEFAULT 'claudeCode',
    name          TEXT NOT NULL UNIQUE COLLATE NOCASE,
    config_dir    TEXT NOT NULL,
    model         TEXT,
    is_default    INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX idx_accounts_one_default ON accounts (is_default) WHERE is_default = 1;
