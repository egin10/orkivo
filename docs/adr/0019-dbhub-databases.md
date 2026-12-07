# ADR 0019: Database access for agents through DBHub

Status: Accepted (2026-12-07)

## Context
Users want agents started from Orkivo to query their databases. DBHub (bytebase/dbhub, MIT) is an MCP server for PostgreSQL, MySQL, MariaDB, SQL Server and SQLite. Claude Code and Codex already load MCP servers from their own configuration. A database connection string usually contains a password.

## Decision
- The **Databases** page (sidebar) registers DBHub as a user-scope MCP server in the accounts the user picks, through the provider's own commands (`claude mcp add --scope user …`, `codex mcp add …`) run with the confirmed executable and the account's `CLAUDE_CONFIG_DIR` or `CODEX_HOME`. Orkivo does not run DBHub itself; the agent starts it with `npx -y @bytebase/dbhub@latest --transport stdio --config <file>`.
- **Read-only by default.** Each connection gets a DBHub TOML file with `readonly = true` on `execute_sql`; turning it off needs an explicit choice and shows a warning. DBHub documents this as a guardrail, not a permission boundary, so the UI and docs also ask for a read-only database user.
- **The DSN stays in one private file.** It is written only to `<app data>/dbhub/<name>.toml` (mode 0600 on Unix) and never returned over IPC, logged or put on a command line. Provider configs hold the file path. Metadata (`<name>.json`: name, engine, read-only flag, accounts) holds no secret.
- **Review first.** The UI shows the exact provider commands before anything runs, and any edit discards the review. Results are reported per account; failed accounts are not recorded. Removing a connection runs `mcp remove` in its accounts and deletes both files; the database is untouched.
- Inputs are validated: the name is `[a-z][a-z0-9-]{0,39}` and the DSN must use a supported scheme with no line breaks.

## Consequences
- Users need Node 22.5+ for `npx`. `@latest` means DBHub updates arrive without review; pinning a vetted version is a follow-up.
- The DSN is stored in plain text in a user-only file, like other provider configuration. Moving it to the system keyring would require DBHub to read secrets from the environment and is deferred.
- DBHub is not bundled, so it needs no entry in `THIRD_PARTY_LICENSES.md`.
