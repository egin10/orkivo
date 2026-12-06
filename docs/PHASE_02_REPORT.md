# Orkivo — Phase 02 Report: Workspace and Terminal (Developer Alpha)

Date: 2026-12-06 · Base: `7e14dce` · Candidate: `9a5b9ff` (on `7e14dce`) · Environment: CachyOS Linux 7.3.6 x86_64, KDE Wayland (UI UAT via XWayland) · Rust 1.100.1 · Node 26.14.0
Workflow: Backend → Frontend → QA, performed sequentially by one agent. Plan and decisions: docs/PHASE_02_PLAN.md (all recommendations approved). Design: ADR 0006.

## 1. Summary
- **P2-01 Sessions survive navigation and reload.**
  - The terminal stays mounted while the app runs.
  - `attach_session` now returns the ack offset, so a reloaded UI re-attaches and output keeps flowing.
- **P2-02 Session history.**
  - Recent sessions are listed with workspace, provider, state and exit code.
  - INTERRUPTED is explained ("app closed unexpectedly").
  - Live sessions that are not attached can be stopped from the list.
- **P2-03 Re-confirm flow.**
  - `EXECUTABLE_CHANGED`/`EXECUTABLE_UNTRUSTED` on start offers "Re-confirm executable".
  - New: a provider update detected on PATH (`pathNow`) is shown on Overview and Sessions with "Use new version".
- **P2-04 Workspace controls.** Inline rename (no `window.prompt`). Remove needs confirmation and states that files are not touched.
- **P2-05 Folder picker.** Native "Choose folder…" via `rfd` (XDG portal / NSOpenPanel). The backend still validates the path.
- **P2-06 Real CLIs.** Claude Code 2.1.337 and Codex CLI 0.174.0 launched, used and ended from Orkivo. No code changes were needed for compatibility.
- **P2-07 Memory investigation.** See §6.

## 2. Files
- **Added:** `docs/PHASE_02_PLAN.md`, `docs/PHASE_02_REPORT.md`, `docs/adr/0006-developer-alpha-session-ux.md`
- **Modified:**
  - `crates/orkivo-core/src/session.rs`: `attach` returns `(sent, scrollback)`.
  - `apps/desktop/src-tauri/{Cargo.toml, src/lib.rs}`: `pick_folder`, `ProfileView.pathNow`, attach frame.
  - `apps/desktop/src/{ipc.ts, App.tsx, Terminal.tsx, App.test.tsx, index.css, test-setup.ts}`
  - `apps/desktop/src/components/ui/{button.tsx, input.tsx}` (focus ring, primary hover); added `components/ui/dialog.tsx` (Base UI Dialog/AlertDialog, already a dependency)
  - `Cargo.lock`: adds `rfd`, `pollster`, `objc2-uniform-type-identifiers`; nothing removed or downgraded.
- **No frontend dependency changes.** `@tauri-apps/plugin-dialog` was tried and reverted (ADR 0006).

## 3. Exit gate (ROADMAP Phase 02 / PRD Developer Alpha)
| Criterion | Status | Evidence |
|---|---|---|
| Launch an installed Claude Code or Codex CLI | PASS (Linux) | Real UAT R1, R3: both started in the workspace folder |
| Interact in a terminal | PASS (Linux) | R1, R3: Unicode input rendered; real window resize reflowed both TUIs. No prompt was submitted (decision 1) |
| End the session cleanly | PASS (Linux), with finding F1 | `/exit` → code 0, Stop → code 143 (Claude); `/quit` → code 0, Stop → SIGTERM (Codex). No leftover processes in the session's process group |
| Reopen workspace and session metadata | PASS | History after restart (fake-CLI UAT), webview-reload re-attach, Vitest re-attach and history tests |
| Run from a selected folder | PASS (Linux) | D-Bus shows `FileChooser.OpenFile` with `directory=true`; the human confirmed picking a folder in the KDE dialog fills the path (§5c) |
| Workspace removal preserves files | PASS | `migration_and_crud_roundtrip` (file kept), UAT: `keep.txt` intact after Remove |
| One active profile per provider | PASS | Phase 01 schema; both providers confirmed at once |
| CI on the candidate SHA | PASS | Run 47590806861 (`platforms: all`) on `9a5b9ff`: ubuntu-24.04, macos-15 and windows-2025 all PASS |
| Idle memory (revised target ≤ 350 MiB total PSS, Linux x86_64 release) | PASS | 310–313 MiB (§6) |
| macOS native UAT | NOT RUN | Mac mini M2 unavailable. Announcing macOS support waits for UAT on the Mac mini M2 |
| Windows | Deferred | PTY/process-tree cleanup and trust policy deferred; CI matrix (Linux, macOS, Windows) kept for build/test |

## 4. Commands and results (Linux, final candidate working tree on `7e14dce`, last run 2026-12-06)
| Command | Result |
|---|---|
| `cargo fmt --all --check` | PASS |
| `cargo clippy --workspace --all-targets --locked -- -D warnings` | PASS |
| `cargo test --workspace --locked` | PASS: 24 tests (22 core + 2 IPC, 0 failed); earlier iterations repeated 3× |
| `npm run typecheck` / `lint` / `test` / `build` | PASS: 1 test file, 14 Vitest tests, 0 failed (9 new in Phase 02: rename/remove dialogs, keyboard dialog + focus return, re-attach + history, re-confirm on start, provider update, start summary + state text, workspace → session path, unconfirmed provider round trip, request while running) |
| `git diff --check` | PASS |
| `npm audit` | PASS, 0 vulnerabilities |
| `cargo audit` | PASS: 0 vulnerabilities; RUSTSEC-2026-0543 (`chrono`, unmaintained, transitive) unchanged |
| `npm run tauri build -- --no-bundle` | PASS (release, 1m52s) |

## 5. Native UAT (Linux)
**Fake CLI** (debug build, method as in Phase 01 §5):

| # | Check | Result |
|---|---|---|
| F-1 | 5 MB flood, then navigate to Overview for 3 s and back | PASS: flood completed, then echo works |
| F-2 | Webview reload during a live session | PASS: status "Running (re-attached)", scrollback restored, input works |
| F-3 | 5 MB flood *after* re-attach, followed by a unique marker echo | PASS: marker shown after 622 ms. Ack offset correct, no stall at 512 KiB |
| F-4 | Simulated Claude update (symlink `versions/1` → `versions/2`) | Found: launches kept using v1. Fixed: `pathNow` note + "Use new version" → re-confirmed, next session ran v2 |
| F-5 | Inline rename, remove with confirmation | PASS: dialog text names the folder; `keep.txt` intact; workspace and its sessions removed from the DB |
| F-6 | Folder picker | Partial: portal `OpenFile` sent (title, `directory=true`). Selecting needs a human (XTest is blocked) |

**Real CLIs.** Fresh data dir, test folder in scratchpad. No prompt was submitted, so no inference ran. The only Enter keys sent were the local commands `/exit` and `/quit`, typed into an input box cleared with Ctrl-U.

| # | Check | Result |
|---|---|---|
| R1 | Claude Code 2.1.337: confirm, start | PASS: TUI rendered, cwd = workspace folder, native login state shown by the CLI (Orkivo read no credentials) |
| R2 | Claude: Unicode input, resize 900×600, clear, `/exit` | PASS: `héllo 日本 ünï` rendered; reflowed to 80 columns; exit code 0 |
| R3 | Claude: start, then Stop | PASS: code 143 (SIGTERM handled by the CLI); 0 child processes left |
| R4 | Codex CLI 0.174.0 (`codex.js` via `node` shebang): start, Unicode, resize 1200×780, clear, `/quit` | PASS: exit code 0 |
| R5 | Codex: start, then Stop | PASS: exited by SIGTERM; 0 processes in the session's group, but see F1 |
| R6 | History shows all 4 sessions with correct providers and exit codes | PASS |

## 5b. UI/UX direction (applied 2026-12-06)
- **Theme tokens** (`index.css`):
  - Shared `--brand: #e84393` feeds `--primary`, `--ring` and the sidebar tokens in light and dark mode.
  - Light mode uses warm neutrals (`#faf8f5` page, white cards, `#e7e2db` borders); dark mode uses charcoal (`#1c1b1a` page, `#262422` cards).
  - `--success` and `--warning` were added for state badges.
- **Contrast (WCAG, computed):**

  | Pair | Ratio |
  |---|---|
  | Primary button text `#1c1917` on `#e84393` | 4.71 (AA). White on pink is only 3.71, so it is not used |
  | Hover `color-mix(brand, white 15%)` | 5.58 |
  | Brand focus ring / active bar vs page | 3.5 light, 4.63 dark (non-text ≥ 3) |
  | Body and muted text | ≥ 5.08 in both modes |
  | Success / warning / destructive text | ≥ 5.08 |

  - The default shadcn hover (`bg-primary/80`) would drop below AA in dark mode, so it was replaced.
  - The focus ring is now a solid 2 px brand ring with an offset (it was 50% opacity).
  - Disabled controls keep 50% opacity and no pointer events.
- **Navigation:** the active page gets a tinted background, a bold label and a 3 px brand bar (`aria-current="page"`), so the state does not rely on colour alone.
- **Workspaces:**
  - Labelled form card ("Folder (optional, needed for terminal sessions)" next to "Choose folder…").
  - Rename uses an Orkivo dialog. Remove uses an alert dialog that names the folder and states that files are not touched.
  - Base UI provides the focus trap, Escape to close, and focus return to the trigger. This replaces the inline editors from earlier in Phase 02.
- **Sessions:**
  - Labelled "Workspace folder" and "Provider (connection profile)" selects.
  - A "Will start … in … using …" summary is shown before Start.
  - State badges use icon plus text (Not started, Starting, Running, Stopping, Stopped, Failed, Interrupted).
  - While a session runs, Start is replaced by a prominent Stop next to the Running badge.
  - The terminal and history are separate bordered panels. The page is a column of panels, which leaves room for later panels; no Chat UI or placeholder was added.
- **Bug found during native check:** the xterm canvas overflowed onto the history panel, because fitting followed only window resize. Fixed: a `ResizeObserver` fits to the panel, and the panel clips overflow.

| Check (native, debug build, fake CLI) | Result |
|---|---|
| Light mode Sessions: selection summary, Running badge, Stop | PASS (screenshot) |
| Dark mode Sessions and Workspaces + rename dialog | PASS (screenshot) |
| Terminal input (Unicode) after restyle; re-attach after HMR reload | PASS |
| Window resize reaches the PTY (119 → 80 columns); terminal stays inside its panel | PASS |
| Dialog: focus moves into the input on open; Escape closes; focus returns to "Rename" | PASS (native) + Vitest |
| Visible focus ring under real keyboard Tab | PASS (human, §5c). The agent could not test it: synthetic events do not set WebKit's `:focus-visible` modality |
| Review follow-up (ui-ux-pro-max, fixes 1–2): sidebar shows "▶ Running · Claude Code · P2" on every page and links to Sessions; disappears after Stop | PASS (native light/dark + Vitest) |
| Review follow-up: while running, the active choice is full-contrast text ("Active session: Claude Code · P2") instead of dimmed disabled selects; provider options show only the label; folder/executable paths on their own lines | PASS (native + Vitest). Indicator text uses the foreground colour (green text would be 4.26:1 on hover in light mode); only the icon is green |
| **Workspace → session path:** a "Start session" button on each workspace with a folder opens Sessions with that workspace preselected. It never launches by itself (Vitest asserts no `start_session` call). Focus moves to Start, or to the first missing prerequisite | PASS (native + Vitest) |
| Workspace without a folder: no Start button, hint explains how to get a folder | PASS (native + Vitest) |
| Provider not confirmed: "Before you start" lists it with "Confirm executable" (opens Overview); the workspace choice survives the round trip | PASS (native + Vitest) |
| Request for another workspace while a session runs: shows "A session is already running. Stop it to start one in Beta."; the running session and its display are untouched; Beta is preselected after Stop | PASS (native + Vitest). The first implementation retargeted the active-session label; caught by the test and fixed |
| Native flow: Workspaces → Start session (Alpha) → Confirm executable → back → Start → Workspaces/Overview (sidebar indicator) → Stop visible in viewport → Stopped; 1 launch total, 0 leftover processes | PASS |
| Dark mode native `<select>` was white with unreadable text (WebKitGTK ignores the page theme without `color-scheme`) | Found and fixed (`color-scheme` per theme); PASS after fix (screenshot) |
| Pink focus ring visible on a programmatically focused button (native dark screenshot) | PASS. Ring under a real Tab key: PASS (human, §5c) |
| Keyboard Tab through sidebar and forms | PASS (human, §5c). Keyboard exit from the focused terminal (xterm captures Tab): NOT RUN |
| Screen reader | NOT RUN |

## 6. Memory investigation (P2-07)
- **Method:** release build. PSS from `smaps_rollup` 10 s after launch on Overview, summed over the app and its descendants. Fresh data dir, stand-in CLIs, warm cache. Same method as Phase 00.

| Variant | Runs | Main | WebProcess | NetworkProcess | Total |
|---|---|---|---|---|---|
| Baseline (Phase 02 tree) | 3 | 99–101 | 175–179 | 35–36 | **310–313 MiB** |
| `WEBKIT_DISABLE_COMPOSITING_MODE=1` | 2 | 99 | 174–175 | 35 | 308–309 MiB |
| `WEBKIT_DISABLE_DMABUF_RENDERER=1` | 2 | 104 | 129–131 | 35–37 | **270 MiB** |
| Both | 2 | 104–106 | 130 | 35–36 | 270–271 MiB |

- **Breakdown** (baseline, MiB):

  | Process | Anon | File-backed |
  |---|---|---|
  | main | 50 | 48 |
  | WebProcess | 82 | 95 |
  | NetworkProcess | 22 | 13 |

  - File-backed pages are shared system libraries: `libwebkit2gtk` 45+10, `libjavascriptcoregtk` 21, Mesa `libLLVM` 16+16, `libgallium` 8+6, GTK.
  - The largest anon items are the JS/DOM heap (`WKFastMalloc`, 38+10) and the Rust heap (20).
- **Findings:**
  - About 156 MiB of file-backed system libraries alone exceed the 150 MiB target. **The target is not reachable with WebKitGTK on Linux**, whatever the app does.
  - The always-mounted terminal costs about 2 MiB versus Phase 00 (308 MiB).
  - `WEBKIT_DISABLE_DMABUF_RENDERER=1` saves about 40 MiB by switching off the GPU DMA-BUF renderer. Its rendering, performance and power impact is not measured, so it is not applied.
- **Decision (human, 2026-12-06):** the target is now **≤ 350 MiB total idle PSS on Linux x86_64, release build, including the WebView processes** (PRD updated). The 310–313 MiB baseline **PASSES**. History: earlier results (Phase 00: 308 MiB; this phase: 310–313 MiB) exceeded the previous 150 MiB target. macOS (WKWebView) gets a separate baseline and target, measured on the Mac mini M2 when available. The DMA-BUF env is not applied.

## 7. Findings
| Severity | Finding | Status |
|---|---|---|
| Medium | **F1: Stop boundary with Codex.** Orkivo's Stop ends the terminal session it manages (the CLI and its process group). Codex CLI 0.174 also uses an external, long-lived `codex app-server` daemon (here started 2026-12-05 23:40, outside Orkivo). The daemon and the processes it manages (observed: an MCP server, `codebase-memory-mcp`, with the workspace folder as cwd) can keep running after Stop. Orkivo does not own them and does not kill them | **Open** (accepted by the human 2026-12-06). Evaluate in Phase 03 together with the Codex app-server integration |
| Medium | Simulated Claude update kept launching the old version silently (F-4) | Fixed in this phase (`pathNow`, "Use new version") |
| Low | Signal exits show the CLI's own code (Claude 143) or a generic code 1 (Phase 01 note) in the history Exit column | Documented |
| Low | Scrollback replay and live output may interleave right after a reload | `shortcut:` in code; rare |
| Low | Session history is a flat list of 100 entries, not grouped per workspace | Acceptable for alpha |
| Info | rfd on Windows/macOS verified only by CI | CI PASS on `9a5b9ff` (run 47590806861) |
| Info | Changing an existing workspace's folder needs a backend command; the UI suggests creating a workspace with a folder | Candidate for a later small change |
| Info | JS bundle > 500 kB (mostly xterm) | Not addressed |

## 5c. Human confirmation (Linux)
On 2026-12-06 the human confirmed that the manual Linux UAT and the local checks are OK. That confirmation covers the manual steps requested in this report:
- Workspaces → "Choose folder…" → pick a folder in the KDE portal dialog → the path appears in the field.
- Tab through the sidebar and the forms: the pink focus ring is visible in light and dark mode.
- The local frontend and Rust checks (§4).

Keyboard focus-ring and folder-pick rows in §5b are therefore PASS by human confirmation. Screen reader testing remains NOT RUN.

## 8. Phase 02 gate status
**CLOSED (2026-12-06, human decision; Linux).** CI run 47590806861 PASSED on the candidate `9a5b9ff` (Linux, macOS, Windows). Linux evidence is complete:
- Automated checks: §4.
- Agent native UAT: §5, §5b.
- Human UAT: §5c.
- Memory target: PASS (§6).


| Item | Status |
|---|---|
| macOS native UAT | NOT RUN. Announcing macOS support waits for UAT on the Mac mini M2 |
| Windows PTY | Deferred |
| F1 (Codex daemon) | Open, Phase 03 |
| Phase 03, tag, release | Need separate approval |
