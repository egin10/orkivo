# ADR 0022: MCP servers in Settings

Status: Accepted (2026-12-10)

## Context
Users add MCP servers to Claude Code or Codex with commands such as `claude mcp add --transport http hub http://127.0.0.1:8080/mcp --header "Authorization: Bearer …"`. Everyday users should not need a terminal for this, and it should be easy to see which account has which server.

## Decision
- **Settings → MCP** (between Accounts and Databases) lists, for every account (each provider's default login, then the added accounts), the MCP servers configured at user scope, and installs a server into one or more accounts of one provider.
- **Listing.** Claude Code: Orkivo reads the top-level `mcpServers` of the account's `.claude.json` (`$CLAUDE_CONFIG_DIR/.claude.json`, or `~/.claude.json` for the default login) instead of `claude mcp list`, which starts every server to check its health. Codex: `codex mcp list --json` through the confirmed executable. Only names, transport, command or URL and the *names* of env variables and headers are returned over IPC; their values, which often hold tokens, are never read into the result.
- **Installing** goes through the provider's own command with the account's `CLAUDE_CONFIG_DIR` or `CODEX_HOME`, as argument arrays: `claude mcp add --scope user --transport http|stdio …` with `--header` / `-e`, and `codex mcp add <name> --url …` or `-- <command>` with `--env`. Codex's CLI cannot set HTTP headers, so that combination is refused. Results are per account; a failed account does not stop the others.
- **Review first.** The exact commands are shown with env and header values replaced by `••••`; any edit discards the review.
- **Removing** runs `mcp remove` for one server in one account. Servers registered by Databases (ADR 0019) are labelled and removed from Databases only.
- **Validation.** New names `[a-z][a-z0-9_-]{0,63}`; existing names may not start with `-` or contain spaces or control characters. URLs are `https://`, or `http://` only for `127.0.0.1`, `localhost` or `[::1]`, without credentials. Env names `[A-Za-z_][A-Za-z0-9_]*`, header names HTTP tokens, values one line.

## Consequences
- Header and env values are stored by the provider in the account's config file as plain text, exactly as when the command is typed in a terminal; the form says so. Keeping them in the system keyring is deferred.
- An MCP server runs with the user's permissions; the form asks users to install only servers they trust.
- Project-scope servers (`.mcp.json`), OAuth sign-in for remote servers and editing an installed server are not covered yet.
