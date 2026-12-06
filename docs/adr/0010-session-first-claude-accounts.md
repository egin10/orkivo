# ADR 0010: Session-first navigation and Claude account/model per session

Status: Accepted by the human (2026-12-06); PRD, ROADMAP and ARCHITECTURE revised · Date: 2026-12-06

Current profile and installed inventory direction is recorded in [ADR 0013](0013-open-source-provider-profiles.md).

The current [PRD](../PRD.md) supersedes the original mode navigation with a single developer workspace.

## Context
The human (Product Owner) wants Orkivo to support several Claude Code logins side by side, each in its own `CLAUDE_CONFIG_DIR` folder, started with a chosen model. Sessions are the priority. Chat and AI Agents should go away.

The human removed Universal Alpha (structured Chat) from the PRD. Chat and AI Agents are removed from the UI; their code and stored conversations are kept (not shown) until a separate cleanup with backup is approved.

No external code was used. Only the documented Claude Code `CLAUDE_CONFIG_DIR` environment variable and `--model` flag are used.

## Decision
- **Navigation:** neither mode shows `Chat` or `AI Agents`. Simple Mode shows Sessions, Workspaces (with folder) and Settings and opens on Sessions; Advanced Mode adds Overview, Usage, Plugins, Skills and Host/Remote.
- **Per-session launch options** (`LaunchOptions { configDir?, model? }`, `start_session` argument `launch`, optional):
  - Claude Code only; set for another provider → `INVALID_INPUT`.
  - `configDir`: must be an existing absolute folder (`~/` expanded) and is canonicalised like workspace roots. It becomes `CLAUDE_CONFIG_DIR` for the child process only. Orkivo never reads that folder or its credentials; login stays with Claude Code (`/login`).
  - `model`: ≤ 64 chars of `[A-Za-z0-9._:\[\]-]`, must not start with `-`, passed as the `--model` argv pair (argument array, no shell).
  - Empty values mean Claude Code's default (`~/.claude`, default model).
- Sessions pick an Orkivo account (ADR 0013); its folder and default model fill these options. The default account is preselected.

## Alternatives
- Delete Chat/AI Agents and their data now: rejected until the PRD changes; it would drop local conversation history.
- Accounts table plus account management UI: added later by ADR 0013 (migration 0010).
- Depending on an external account CLI: rejected (ADR 0013).

## Consequences
- Session history does not yet record which account or model a session used.
- Chat code (`Chat.tsx`, `chat.rs`, chat IPC, conversation tables) is now dead code; removing it and its data needs a backup plan and separate approval.
- Open question: is a named accounts list needed?
