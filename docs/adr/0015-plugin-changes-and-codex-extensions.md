# ADR 0015: Plugin changes per account, and Codex extension support

Status: Accepted by the human (2026-12-06) · Date: 2026-12-06 · Implements part of ADR 0013

## Codex spike (Linux x86_64, codex-cli 0.174.0)
- `codex plugin list` and `codex plugin list --json` gave no output within 60 s (exit 124). `codex plugin marketplace list` answered (one marketplace).
- Skills: `CODEX_HOME/skills/*/SKILL.md` with the same YAML frontmatter as Claude Code; built-in Skills under `skills/.system/`.
- `codex mcp list --json` works. Orkivo does not show MCP servers yet.

Decision: Codex **Skills = Supported** (account Skills, plus built-ins marked "built-in"). Codex plugins (installed, available, details, changes) stay **Unknown**, and the UI says so instead of guessing. Codex project Skills are not listed until their folder is verified.

## Plugin changes (Claude Code)
- Actions: install, remove (uninstall), enable, disable, through the documented `claude plugin … --scope user --json` with the account's `CLAUDE_CONFIG_DIR`. Each change targets one account and is confirmed in the UI first.
- Install and Enable need explicit "may run code" approval, enforced in the core (`approve_code`). Hook status cannot be known before install, so it counts as present.
- Remove passes `--keep-data`. Deleting a plugin's saved data is a separate, destructive choice and is not offered.
- No `-y` and no `--accept-command`: plugins that need a marketplace-declared command are refused by the CLI, and Orkivo shows that message. No `--marketplace`: only plugins from marketplaces the account already has.
- Only user-scope installs are changed. Project and local installs belong to a repository and are shown read-only.
- Bounded output, plugin id validated (`[A-Za-z0-9._@-]`, not starting with `-`), 300 s timeout, inventory refreshed afterwards.

## Not done
- Applying one change to several accounts at once. Skill install, copy and remove. Marketplace management. MCP server view.
