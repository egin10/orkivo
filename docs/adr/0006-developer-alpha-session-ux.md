# ADR 0006: Developer Alpha session UX, folder picker and provider updates

Status: Accepted for Phase 02 (pending human review) · Date: 2026-12-06

## Decision
- **Sessions outlive the page.**
  - The Sessions view stays mounted (hidden) while the app runs, so its output channel and acks continue during navigation.
  - After a webview reload, the UI re-attaches to the newest active session. `attach_session` returns `[sent: u64 LE][scrollback]`. The UI adds `sent` to its cumulative acks; without it, acks after re-attach would stay below `sent`, and output would stall once the 512 KiB window fills.
- **Folder picker: `rfd` 0.18** with `default-features = false, features = ["xdg-portal"]`, exposed as one `pick_folder` command.
  - Linux uses the XDG Desktop Portal over D-Bus (no GTK); macOS uses NSOpenPanel.
  - The returned path is only a form suggestion. `create_workspace` validates it like typed input, which also stays available.
  - Rejected: `tauri-plugin-dialog` 2.8.4 (latest 2.x). Adding it downgraded `tauri-runtime-wry`/`wry` (0.58 → 0.57) and the gtk-rs stack (0.19/0.22 → 0.18) in the lockfile.
- **Provider updates.**
  - Claude Code installs each version under `~/.local/share/claude/versions/<v>`, so an update changes the canonical path.
  - Orkivo keeps launching the confirmed (still trusted) executable. `list_connection_profiles` reports `pathNow` when PATH resolves elsewhere, and the UI offers "Use new version", which re-runs the trust check and confirmation.
  - Orkivo never switches silently.
- **Workspace rename/remove** use inline controls instead of `window.prompt`. Removal requires a second click and states that files are not touched; it deletes workspace metadata and its session history (FK cascade).

## Consequences
- One extra small dependency tree: `rfd`, `pollster`, and `objc2-uniform-type-identifiers` on macOS.
- Live output written while the scrollback is replayed after a reload may render out of order (marked `shortcut:` in code).
