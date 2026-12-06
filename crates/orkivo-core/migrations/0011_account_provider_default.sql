-- ADR 0013: accounts belong to a provider; one default per provider instead of one overall.
DROP INDEX idx_accounts_one_default;
CREATE UNIQUE INDEX idx_accounts_default_per_provider ON accounts (provider_kind) WHERE is_default = 1;
