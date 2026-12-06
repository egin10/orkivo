# ADR 0016: Choosing target accounts, comparing accounts, and installing Skills

Status: Accepted by the human (2026-12-06) · Date: 2026-12-06 · Extends ADR 0013 and ADR 0015

## Decision
- **Targets per change.** Every plugin change (install, remove, enable, disable) and every Skill install opens a confirmation panel with one checkbox per profile of the selected provider:
  - The selected account is checked by default.
  - "All accounts" checks every Orkivo account, but never the provider's own login (`~/.claude`). That login stays opt-in, because it is the user's personal setup outside Orkivo.
  - Profiles that would be a no-op are shown as "…, skipped": already installed, not installed, already enabled or disabled, installed in project or local scope, or inventory not loaded.
- **Sequential execution.** Changes run one account after another (shared marketplace caches). A failure does not stop the others; there is no rollback. Results are listed per account, and every inventory is reloaded afterwards. Code-running approval is given once and applies to the listed targets.
- **Compare accounts.** A plugin × account table (✓ enabled, off, – missing, ? unreadable) with "Install on missing", which preselects only the accounts that lack the plugin.
- **Skill install.** The user picks a local folder that contains `SKILL.md`.
  - Orkivo previews it (name, description, file count, size, start of SKILL.md), then copies it into `<home>/skills/<folder name>` of each chosen account (Claude Code and Codex, same layout).
  - Limits: folder name `[A-Za-z0-9][A-Za-z0-9_-]{0,31}`; at most 200 regular files and 5 MiB; symlinks and special files are refused.
  - An existing skill with the same name is never overwritten (Conflict).
  - The copy goes into a temporary folder and is renamed into place, so an interrupted copy never leaves a half skill.
- All profile inventories of a provider load once in parallel when the page opens. Plugin changes still run one at a time.

## Not done
- Removing or updating Skills, installing Skills from git or a URL, and comparing Skills across accounts.
