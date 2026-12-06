CREATE TABLE account_usage_snapshots (
    account_id TEXT PRIMARY KEY NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    payload TEXT NOT NULL,
    observed_at_ms INTEGER NOT NULL,
    refresh_failed INTEGER NOT NULL DEFAULT 0
);
