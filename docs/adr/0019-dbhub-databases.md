# ADR 0019: Database access for agents through DBHub

Status: Accepted (2026-12-07)

## Context
Users want agents started from Orkivo to query their databases. DBHub (bytebase/dbhub, MIT) is an MCP server for PostgreSQL, MySQL, MariaDB, SQL Server and SQLite. Claude Code and Codex already load MCP servers from their own configuration. A database connection string usually contains a password.

## Decision
- The **Databases** page (sidebar) registers DBHub as a user-scope MCP server in the accounts the user picks, through the provider's own commands (`claude mcp add --scope user …`, `codex mcp add …`) run with the confirmed executable and the account's `CLAUDE_CONFIG_DIR` or `CODEX_HOME`. Orkivo does not run DBHub itself; the agent starts it with `npx -y @bytebase/dbhub@latest --transport stdio --config <file>`.
- **Always read-only.** Each connection gets a DBHub TOML file with `readonly = true` on `execute_sql`; there is no read-write option, so agents cannot run DML or DDL. Connections saved by earlier builds are rewritten to this config when the page loads. DBHub documents this as a guardrail, not a permission boundary, so the UI and docs also ask for a read-only database user.
- **Explain before running.** The config also enables `explain_sql` and sets the source `description`, which DBHub shows to agents: show the full SQL, run `explain_sql`, report the plan, estimated rows, cost and run time, and ask the user before any query estimated over 10 seconds. This is an instruction the agent follows, not something DBHub enforces, and the run time is the agent's estimate from the plan.
- **Export and import without passwords.** Export writes `orkivo-databases.json` (`format: orkivo-databases/1`) with each connection's name and DSN, the password and secret query values replaced by `PASSWORD`. Import validates names and DSNs and only fills the add form, so the user enters the password, picks accounts and reviews the commands as for a new connection.
- **The DSN stays in one private file.** It is written only to `<app data>/dbhub/<name>.toml` (mode 0600 on Unix) and never returned over IPC, logged or put on a command line. Provider configs hold the file path. Metadata (`<name>.json`: name, engine, read-only flag, accounts) holds no secret.
- **Review first.** The UI shows the exact provider commands before anything runs, and any edit discards the review. Results are reported per account; failed accounts are not recorded. Removing a connection runs `mcp remove` in its accounts and deletes both files; the database is untouched.
- **Changing accounts.** A saved connection's accounts can be edited (`dbhub_set_targets`): added accounts get the same `mcp add` as a new connection, pointing at the existing config file, and removed accounts get `mcp remove`. The DSN is neither needed nor rewritten; only the metadata file changes. Each account is reported separately and a failed one keeps its previous state. At least one account must stay; removing all access is done by removing the connection. As with adding, the UI first shows the exact `mcp add` / `mcp remove` commands (`dbhub_preview` with `removed`), and changing a checkbox discards that review.
- Inputs are validated: the name is `[a-z][a-z0-9-]{0,39}` and the DSN must use a supported scheme with no line breaks.

## Consequences
- Users need Node 22.5+ for `npx`. `@latest` means DBHub updates arrive without review; pinning a vetted version is a follow-up.
- The DSN is stored in plain text in a user-only file, like other provider configuration. Moving it to the system keyring would require DBHub to read secrets from the environment and is deferred.
- DBHub is not bundled, so it needs no entry in `THIRD_PARTY_LICENSES.md`.
