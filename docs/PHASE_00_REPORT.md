# Orkivo — Phase 00 / Sprint 01 Report

Date: 2026-12-05, gate closed 2026-12-06 · Gate candidate SHA: `259ec87` (CI run 47549291567) · Environment: CachyOS Linux 7.3.6, x86_64, Wayland + XWayland · Rust 1.100.1 · Node 26.14.0 / npm 12.2.3 · WebKitGTK 4.1
Workflow: Backend → Frontend → QA, performed **sequentially by one agent** (no delegation used). After human approval, the repo was initialized and pushed to `github.com/egin10/orkivo` (private) on 2026-12-05.

## 1. Implementation summary
- Cargo workspace with `crates/orkivo-core`, which has no Tauri dependency (`cargo tree` confirms), and `apps/desktop/src-tauri`.
- Core: SQLx/SQLite migration + workspace CRUD with input validation; Claude Code / Codex CLI detection (PATH plus `--version`, timeout, bounded output); a portable-pty session with input, resize, exit code and process-group cancel.
- Tauri 2.13 shell: 9 typed commands, a `Channel` output stream, stable error codes, `core:default` capability only, restrictive CSP, and sessions cancelled on app exit.
- React 19 + Vite 8 + strict TS + Tailwind 4 + shadcn (button/input/card/badge): sidebar with all PRD sections, light/dark theme, honest empty states (no metrics), provider overview, workspace CRUD, and an xterm.js demo terminal.
- Lint/test/build tooling, a GitHub Actions matrix (pinned action SHAs; since `cb1384b` it runs only on PRs to `main` or by manual dispatch), ADRs 0001–0004, and a README with setup instructions.

## 2. Architecture decisions
See docs/adr/0001–0004. Key points:
- Tauri 2 stable rather than the 3.0 alpha.
- TypeScript 5.9 rather than 7.
- Raw SQLx queries instead of compile-time macros.
- Only the `workspaces` table for now.
- The IPC exposes no arbitrary command execution. The PTY runs one fixed demo program.
- Output is sent as raw bytes.
- Unix cancel kills the whole process group.

Not added, because nothing needs them yet: Zustand, tracing, reqwest, keyring.

**Doc conflict for your review:** none blocking. The ARCHITECTURE.md layout lists core submodules `workspace,provider,session,storage,security,extension,usage`. I created only `storage`, `provider` and `pty`, following the "no speculative modules" rule.

## 3. Files created or modified
Modified: `README.md` (status line updated from "planning bundle"; setup and commands added).
Unchanged: AGENTS.md, CLAUDE.md, START_HERE.md, docs/PRD.md, ARCHITECTURE.md, TECH_STACK.md, ROADMAP.md, docs/adr/README.md.
Created:
```
Cargo.toml  Cargo.lock  rust-toolchain.toml  .gitignore
.github/workflows/ci.yml
crates/orkivo-core/{Cargo.toml, migrations/0001_workspaces.sql, src/{lib,storage,provider,pty}.rs}
apps/desktop/{package.json, package-lock.json, index.html, vite.config.ts, tsconfig.json, tsconfig.node.json,
              eslint.config.js, components.json, .gitignore}
apps/desktop/src/{main.tsx, App.tsx, Terminal.tsx, ipc.ts, index.css, App.test.tsx, test-setup.ts, vite-env.d.ts,
                  lib/utils.ts, components/ui/{button,input,card,badge}.tsx}
apps/desktop/src-tauri/{Cargo.toml, build.rs, tauri.conf.json, .gitignore, capabilities/default.json, icons/*, src/{main,lib}.rs}
docs/adr/000{1,2,3,4}-*.md  docs/PHASE_00_REPORT.md
```
Generated, not source: `target/`, `apps/desktop/node_modules/`, `apps/desktop/dist/`, `apps/desktop/src-tauri/gen/`. The default Tauri icons come from create-tauri-app (placeholder, not Orkivo branding).

## 4. Task status
| ID | Task | Status | Evidence |
|---|---|---|---|
| ORK-001 | Review PRD and scope | PASS (agent side) / human approval pending | All docs read; out-of-scope list respected (no cloud/mobile/billing/marketplace/orchestration) |
| ORK-002 | Review architecture/stack | PASS | ADRs 0001–0004; versions checked against npm/crates.io on 2026-12-05 |
| ORK-003 | Initialize repository | PASS | Existing files preserved (only README edited). Scaffold generated in a temp dir and merged. Repo initialized and pushed after approval |
| ORK-004 | Scaffold Tauri React TS | PASS | `npm run tauri build -- --no-bundle` built; the release binary launched and stayed up with WebKit processes; DB created and migrated |
| ORK-005 | Tailwind/shadcn | PASS | `npm run build` passes; shadcn primitives built on @base-ui/react |
| ORK-006 | Minimal app shell | PASS (automated) / visual UAT pending | Sidebar, empty states, theme toggle; Vitest checks there are no fake metrics |
| ORK-007 | Cargo workspace | PASS | `cargo tree -p orkivo-core` has no tauri |
| ORK-008 | SQLite spike | PASS | `storage::tests` (temp DB, migration, CRUD, reopen, validation, user files survive delete) |
| ORK-009 | Typed IPC spike | PASS (request/result) / event path: manual UAT pending | Rust `typed_ipc_request_result_and_error_contract` (Tauri mock runtime, real handlers) + Vitest mocked-IPC tests. The Channel event stream has no automated test |
| ORK-010 | Provider detection | PASS | Fixture tests: found+version, missing, non-executable, version failure → unknown. Real machine: both CLIs found via `list_providers` |
| ORK-011 | Interactive PTY spike | PASS (core, Linux) / UI terminal UAT pending | Tests: Unicode input/output, exit code 7, resize seen by `stty size`, cancel kills the background grandchild (no orphan), input validation |
| ORK-012 | Lint/test/CI | PASS | Local gates pass. Candidate `259ec87` is green in CI run 47549291567 on Linux, macOS and Windows (§5) |
| ORK-013 | Native UAT | Linux PASS (automated; physical keyboard NOT RUN) · macOS NOT RUN | See §9 |

## 5. Test commands and results
Local gates were rerun 2026-12-06 on Linux x86_64 at `cb1384b`, with a clean working tree:

| Command | Result |
|---|---|
| `cargo fmt --all --check` | PASS |
| `cargo clippy --workspace --all-targets --locked -- -D warnings` | PASS (0 warnings) |
| `cargo test --workspace --locked` | PASS: 11 tests (10 core + 1 IPC), 0 failed |
| `npm ci` / `npm audit` | PASS, 0 vulnerabilities |
| `npm run typecheck` | PASS |
| `npm run lint` | PASS |
| `npm test` | PASS: 3 tests |
| `npm run build` | PASS (warning: JS chunk > 500 kB, mostly xterm) |
| `npm run tauri build -- --no-bundle` | PASS (release, 1m01s; binary sha256 prefix `4a2cd518d9631d0f`) |
| Launch + close smoke (5 runs, §7) | PASS: starts, migrates a fresh DB, exits on SIGTERM with 0 leftover child processes |
| `cargo audit` (cargo-audit 0.23.0, installed user-level with approval 2026-12-06; RustSec DB 1617 advisories; 465 crates in Cargo.lock) | **PASS**: exit 0, 0 vulnerabilities. 1 warning: RUSTSEC-2026-0543 `chrono` 0.4.45 unmaintained (no fixed upgrade). Transitive only (`tauri-utils` 2.11.0 → `serde_with` 3.25.0 → `chrono`). `cargo tree -i chrono --target all` prints nothing, so it is in Cargo.lock but not compiled for any target. No dependency change made; tracked for when Tauri drops it |
| Installer bundles (deb/rpm/AppImage) | NOT RUN: out of Phase 00 scope |

CI history (each result applies **only** to its own SHA):

| Run | SHA | ubuntu-24.04 | macos-15 | windows-2025 |
|---|---|---|---|---|
| 47542598086 | `064fb25` | PASS | PASS | FAIL (Unix-only code unused under `-D warnings`) |
| 47543397222 | `8ee145a` | PASS | PASS | FAIL (IPC test origin; Windows uses `http://tauri.localhost`) |
| 47544572097 | `4cc88d3` | PASS | PASS | PASS |
| 47545896184 | `ea35857` | PASS | PASS | PASS |
| none | `cb1384b` | NOT RUN | NOT RUN | NOT RUN |
| 47549291567 (`workflow_dispatch`, `platforms=all`) | `259ec87` (**candidate**) | PASS | PASS | PASS |

`ea35857` → `cb1384b` changes: `ci.yml` triggers, five UI empty-state strings in `App.tsx`, and docs only. Rust code is unchanged. Local gates pass, but there is no CI evidence for `cb1384b` itself.

Provider tests use fake shell-script CLIs. No paid inference and no credential access. The IPC smoke test calls the real `claude --version` / `codex --version` if they are installed.

## 6. Platform compatibility
| Platform | Build | Tests | Native UAT |
|---|---|---|---|
| Linux x86_64 (CachyOS) | PASS | PASS | PASS (automated UI UAT incl. window close, OS resize, screenshots). Physical keyboard: NOT RUN (§9) |
| macOS ARM64 (Mac mini M2) | CI PASS at `ea35857` (macos-15 runner) | CI PASS at `ea35857` (PTY tests included) | NOT RUN: the Mac mini was not available to this session. CI does not substitute for UAT |
| Windows x64 | CI PASS at `ea35857` | CI PASS (storage + IPC tests; PTY tests are Unix-only, so not run) | NOT RUN. **Not validated:** Windows PTY (ConPTY) and process-tree cleanup. The demo returns an error on non-Unix |
| macOS Intel | NOT RUN | NOT RUN | NOT RUN |

CI includes macOS and Windows jobs, but a passing CI run will not substitute for native UAT. PTY tests are `cfg(unix)` and do not run on Windows.

## 7. Known issues and limitations
- **Performance (release build), 2026-12-06:**
  - Setup: SHA `cb1384b`, CachyOS 7.3.6 x86_64, Wayland, 15 GiB RAM.
  - Method: 5 consecutive runs. Each run used a fresh `XDG_DATA_HOME` and a timestamping stand-in `claude` first on PATH, so the real CLI was not run. No user interaction.
  - **Startup** = process launch until the Overview's first IPC call (`list_providers` runs `claude --version`), which proves the window is loaded and IPC works. It does not measure first paint.
  - **Idle memory** = PSS from `/proc/<pid>/smaps_rollup` 10 s after launch on the Overview page, summed over the app and all descendants.
  - **Cache:** warm OS page cache (binary built and run just before). A cold-cache run needs `drop_caches`, which requires root, so it is **NOT RUN**.

  | Run | Startup | PSS total | orkivo-desktop | WebKitWebProcess | WebKitNetworkProcess | Leftover processes after SIGTERM |
  |---|---|---|---|---|---|---|
  | 1 | 318 ms | 309 MiB | 101 | 173 | 35 | 0 |
  | 2 | 317 ms | 309 MiB | 100 | 173 | 35 | 0 |
  | 3 | 305 ms | 307 MiB | 101 | 170 | 35 | 0 |
  | 4 | 305 ms | 306 MiB | 100 | 170 | 35 | 0 |
  | 5 | 307 ms | 308 MiB | 101 | 172 | 35 | 0 |

  - Startup: median 307 ms. **PASS** vs the ≤3 s target (warm cache only).
  - Idle memory: median 308 MiB. **FAIL** vs the ≤150 MiB target. This is consistent with the 306.8 MiB baseline from 2026-12-05 (run on a different SHA with an 8 s sample). The PRD target is kept unchanged. WebKitWebProcess alone (about 170 MiB) is above the target.
- No backpressure on PTY output (Tauri Channel is unbounded). Bytes are serialized as JSON number arrays (inefficient).
- The session-map mutex is held during PTY writes. A child that never reads stdin could stall other session commands.
- Unix cancel uses `kill(1)` via an argv array (marked `shortcut:` in code). Windows has no job-object tree kill.
- Rename uses `window.prompt`. Behaviour in WebKitGTK/WKWebView is unverified.
- The workspace folder path is a text field. No native folder picker yet (it would need a dialog plugin; Phase 02 Developer Alpha).
- No tracing/logging yet. Errors return core messages; storage errors may include SQLite text (no secrets are stored).
- Placeholder Tauri icons. The frontend bundle is 500+ kB.
- `--version` timeout path (5 s kill) has no automated test.

## 8. Security findings
| Severity | Finding |
|---|---|
| Critical / High | None found |
| Medium | Unbounded PTY output channel (memory DoS from a noisy child). Phase 01 gate (bounded PTY output) |
| Medium | Detection executes the first `claude`/`codex` found on PATH with `--version`. No identity validation (ADR 0003) |
| Low | JS dialog title shows the page origin ("JavaScript - http://localhost:1420/"); replace `window.prompt` with an in-app dialog in Phase 02 |
| Low | CSP `style-src 'unsafe-inline'` (xterm/UI inline styles). Scripts stay `'self'`-only |
| Low | No Windows process-tree kill |
| Info | RUSTSEC-2026-0543: `chrono` unmaintained, transitive via tauri-utils/serde_with, not compiled for any target |
| Info | Retracted during the run: I briefly flagged shadcn's `cn` npm dependency as unrelated. It is shadcn-ui's own package (repo shadcn-ui/cn). Generated code restored unchanged |

Controls verified: no generic shell/filesystem IPC; argv arrays only; input size and row/col bounds; workspace deletion never touches files (tested); only the `core:default` capability; no credential/config reads; no network calls from app code; no telemetry.

## 9. Native UAT

### Linux: automated UI UAT (2026-12-06)
- **Build:** debug build of `cb1384b` (same code as the candidate), served by Vite dev.
- **Setup:** fresh `XDG_DATA_HOME`, fresh `mktemp` test folder containing `keep.txt`.
- **Method:** no new tools installed. WebKitGTK's built-in remote inspector (`WEBKIT_INSPECTOR_HTTP_SERVER`) was driven by a small Node script (Node's built-in `WebSocket`). It runs JS in the **real native webview**, so every action goes through the real Tauri IPC, the Rust backend, SQLite and a real PTY.
- **Limits:** clicks and keystrokes are synthetic DOM events, and window size was changed via the terminal container's CSS plus a `resize` event (not an OS window resize). This is not a human visual check.

| # | Check | Status | Evidence |
|---|---|---|---|
| 1 | Overview shows providers | PASS | Claude Code `2.1.337 (Claude Code)` at `~/.local/bin/claude`; Codex `codex-cli 0.174.0` at `~/.local/npm-global/bin/codex` |
| 2 | Theme toggle persists across restart | PASS | dark → light, `localStorage.theme = light`, still light after restart |
| 3 | Workspace create | PASS | "UAT" listed with the test folder path |
| 4 | Workspace rename | PASS (logic) | Renamed to "UAT renamed". `window.prompt` was stubbed, so the native dialog is not verified |
| 5 | Workspace persists after app restart | PASS | "UAT renamed" listed after restart |
| 6 | Remove keeps user files | PASS | List empty after Remove; `keep.txt` still exists with content `test` |
| 7 | Terminal: Unicode input | PASS | Output `echo: héllo 日本 \| size: 35 119` |
| 8 | Terminal: resize reaches the PTY | PASS | `stty size` changed 35 119 → 14 52 |
| 9 | Terminal: Cancel | PASS | Status `Exited (code 1)`. portable-pty reports a signal kill as code 1, not the signal number |
| 10 | Terminal: `exit` → exit code 0 | PASS | Status `Exited (code 0)` |
| 11 | Quit via SIGTERM with a running demo session | PASS | Demo `sh` was running before; after SIGTERM, the app exited and `pgrep -f "[O]rkivo PTY demo"` was empty. Cleanup came from kernel SIGHUP on PTY close, **not** from Orkivo's exit handler |
| 12 | Quit via a window close request with a running session | PASS | Run under XWayland (`GDK_BACKEND=x11`). Demo `sh` was running, then a real `WM_DELETE_WINDOW` (what the X button sends) went to the window via libX11/ctypes. The app exited normally, and `pgrep -f "[O]rkivo PTY demo"` was empty. This is the `RunEvent::Exit` path, but from outside it is not distinguishable whether the handler or kernel SIGHUP ended the child first |
| 13a | Visual rendering and layout | PASS | Screenshots via XGetImage: Overview, Workspaces and Sessions render correctly in dark mode, text readable, no layout breakage |
| 13b | Real OS window resize reaches the PTY | PASS | `XResizeWindow` 1200×780 → 900×560; `stty size` changed 35 119 → 23 80 |
| 13c | Physical keyboard typing into the terminal | NOT RUN (human) | XTest input is not delivered under XWayland on this compositor (a click had no effect). Terminal input was only verified through synthetic DOM input events |
| 14 | Native rename dialog (`window.prompt`) appears in WebKitGTK | PASS (appears) | Real `window.prompt` (not stubbed): WebKitGTK shows an in-webview dialog "New name" prefilled with the current name, with Cancel/OK. Typing into it and pressing OK: NOT RUN (no input injection). The rename logic itself passed in check 4. UX finding (low): the dialog title reads "JavaScript - http://localhost:1420/" |

Remaining human-only (optional, low risk): type directly with the physical keyboard in the demo terminal, and type a new name into the rename dialog and press OK. Command: `cd apps/desktop && npm run tauri dev`.

### macOS (Mac mini M2)
**NOT RUN.** The Mac mini was not available (human decision 2026-12-06: record as NOT RUN). `cb1384b` is not on the remote, so use the `git archive` snapshot of `cb1384b` (transferred locally) or wait for an approved push. CI macOS results do not substitute for this.

## 10. Phase 00 exit gate (ROADMAP, revised 2026-12-06)
### Blockers for closing Phase 00
| Criterion | Status | What closes it |
|---|---|---|
| Candidate SHA verified in CI | **PASS**: `259ec87aa7662044a30a2d0b0bf4175551bf6750`, run 47549291567, Linux/macOS/Windows all PASS. Tested SHA equals the candidate | Done. Later commits that only touch docs (such as recording this result) are not re-run in CI |
| Native Linux UAT | PASS (checks 1–14 automated; real window close, OS resize and screenshots under XWayland). Physical keyboard input NOT RUN | Optional human keyboard check (§9) |
| Native macOS UAT (Mac mini M2) | NOT RUN, **WAIVED** for Phase 00 closure (human decision 2026-12-06) | Must run on the Mac mini before Developer Alpha (Phase 02) |
| Release-build memory measured | Measured; target **FAIL** (308 MiB vs 150 MiB). **Accepted for Phase 00 closure** (human decision 2026-12-06) | Target stays at 150 MiB. Investigation of WebView/app memory is required before Developer Alpha |
| Release-build startup measured | PASS: 307 ms to first IPC, warm OS cache | First launch after reboot: optional, recorded separately, NOT RUN. No root or drop_caches used |
| Dependency audit status | PASS: npm 0 vulnerabilities; cargo audit 0 vulnerabilities, 1 unmaintained warning (§5) | Done |

### Deferrable (recorded, not Phase 00 blockers)
- Windows PTY (ConPTY) and process-tree cleanup: **not validated**. **Deferred** (human decision 2026-12-06) while Windows is outside Developer Alpha scope. Windows stays in the CI matrix for the builds and tests that exist.
- First-launch-after-reboot startup measurement (optional).
- Memory reduction toward 150 MiB: investigation before Developer Alpha (not a Phase 00 blocker).
- Placeholder icons, 500 kB bundle, `--version` timeout test, rename via `window.prompt`.

### Required before any real agent runs (Phase 01 gates, not Phase 00)
- Backpressure / bounded PTY output (Channel is currently unbounded).
- No cross-session lock contention (the session-map mutex is held during writes).
- Executable trust for detected `claude`/`codex` binaries (currently first-on-PATH, no identity check).

**Gate status: CLOSED** (human decision 2026-12-06, at candidate `259ec87`, CI run 47549291567).

Accepted exceptions:
- macOS native UAT NOT RUN and waived; it must run before Developer Alpha.
- Idle memory FAIL (308 MiB vs 150 MiB); investigate before Developer Alpha.
- Windows PTY and process-tree cleanup deferred.
- Linux physical-keyboard check NOT RUN (optional).

## 11. Carry-forward and next decision
Carried into later phases:
- Phase 01 gates before any real agent runs: PTY backpressure / bounded output, no cross-session lock contention, executable trust.
- Before Developer Alpha: macOS native UAT, memory investigation, and replacing `window.prompt` with an in-app dialog.
- Monitor RUSTSEC-2026-0543 (`chrono`, transitive via Tauri).

**Next decision:** Phase 01 (Shared Core and Provider Engine) has not started and needs explicit authorization.
