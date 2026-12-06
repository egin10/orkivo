# Phase 02 Plan: Workspace and Terminal (Developer Alpha)

Status: Approved (all recommendations, 2026-12-06) · Date: 2026-12-06 · Base: `7e14dce`

## Exit gate (ROADMAP)
Launch an installed Claude Code or Codex CLI, interact in a terminal, end the session cleanly, and reopen workspace and session metadata. One active connection profile per provider is sufficient.

PRD Developer Alpha also requires:
- The PTY runs from a selected folder.
- Resize, cancel and exit status work.
- Removing a workspace preserves source files.

## Already in place (Phase 01)
- Engine: supervisor with backpressure, stop/cleanup, executable trust, connection profiles, `list_sessions`, `attach_session`.
- UI: a single terminal on the Sessions page.

## Gaps found while planning
1. **Leaving the Sessions page drops the live session.** `SessionTerminal` unmounts, so its output channel is lost. The session keeps running, but output stalls once the ack window fills, and the UI cannot get it back.
2. **Claude auto-update breaks trust.** On this machine `claude` resolves to `~/.local/share/claude/versions/2.1.337`. Every update produces a new canonical path, so the next launch fails with `EXECUTABLE_CHANGED`. That is the intended behaviour, but the UX needs a clear, one-click re-confirm.
3. **Codex is a script.** It resolves to `codex.js`, which runs via `#!/usr/bin/env node`. Trust covers the script but not `node` (documented in ADR 0005). Not tested with real Codex yet.
4. **Rename uses `window.prompt`.** This is carried over from Phase 00 and must be replaced before Developer Alpha.
5. **No session history in the UI**, and no re-attach after a webview reload.
6. **Folder selection is a typed path.** PRD says "selected folder".
7. **Idle memory is 308 MiB against a 150 MiB target.** Investigation is required before Developer Alpha.

## Work items
| ID | Owner | Task | Acceptance |
|---|---|---|---|
| P2-01 | Frontend | Session survives navigation: the terminal stays mounted (hidden) while the app runs; on webview reload, `attach_session` replays scrollback for active sessions | Switch pages during a flood and come back: no stall, output continues. Reload: the active session reappears with its scrollback |
| P2-02 | Frontend + Backend | Session history: list per workspace (provider, state, start/end, exit code), restored after restart; INTERRUPTED shown clearly | Restart the app: history matches the DB; test with fixtures |
| P2-03 | Frontend | Re-confirm flow: `EXECUTABLE_CHANGED` / `EXECUTABLE_UNTRUSTED` on start shows the new resolved path and a "Re-confirm" action | UAT with a simulated update (a new version file and a relinked symlink) |
| P2-04 | Frontend | Replace `window.prompt` with an in-app rename dialog (existing shadcn primitives); confirm workspace removal and state that files are kept | Component tests; a removal test asserts the folder and files are untouched |
| P2-05 | Frontend + Backend | Folder selection: native folder dialog (see decision 2). The typed path stays as a fallback; validation stays in the backend | Native UAT selects a folder; invalid paths are rejected by IPC |
| P2-06 | Backend | Real-CLI compatibility: launch env (TERM, inherited PATH/HOME, no added secrets), `codex.js` via shebang, exit codes | Native UAT below |
| P2-07 | QA | Memory investigation: measure the breakdown (main vs WebKit processes), release build, WebKit options (e.g. disabling unneeded features), then report options and cost | Written finding with numbers; target decision for the human (see decision 3) |
| P2-08 | QA | Native UAT on Linux with real `claude` and `codex` (see decision 1); report, ADR updates if needed | Report with PASS/FAIL/NOT RUN; CI on the candidate SHA |

Order: P2-01 → P2-02/03/04 → P2-05 → P2-06 → P2-07 (can run in parallel with the UI work) → P2-08.

## Decisions needed (my recommendation first)
1. **Real-CLI UAT and quota.**
   - Recommended: I launch the real `claude` and `codex` in Orkivo, check the start screen, resize, Unicode input to the input box *without sending it*, stop, and `/exit` or Ctrl-C. No prompt is sent, so there is no inference.
   - If you want to prove a full turn, you send one short prompt yourself, manually.
   - Never automated.
2. **Folder picker.**
   - Recommended: `tauri-plugin-dialog` (official, a new dependency in Rust and JS), with permission scoped to folder pick only.
   - Alternative: keep the typed path only (no dependency, but weaker UX against the PRD wording).
3. **Memory target.**
   - Recommended: Phase 02 investigates and reports options with numbers. Changing the 150 MiB target or accepting a deviation is your decision at the gate.
   - The 150 MiB target does not block P2-01 to P2-06.
4. **macOS.**
   - The Mac mini is unavailable, so macOS native UAT stays NOT RUN for Phase 02.
   - Developer Alpha is Linux x64 + macOS ARM64 per PRD, so macOS UAT becomes a precondition for *announcing* Developer Alpha, not for closing Phase 02.

## Out of scope
Structured chat or API keys (Phase 03), multiple profiles per provider, usage tracking, MCP/skills, Windows native PTY cleanup, release packaging.

## Rules
- No commit, push or CI without approval.
- No paid inference by automation.
- No credential access: the CLIs use their own native login, and Orkivo does not read their config or tokens.
