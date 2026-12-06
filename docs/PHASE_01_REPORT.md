# Orkivo — Phase 01 Report: Shared Core and Provider Engine

Date: 2026-12-06 · Base: `545cdd2` · Candidate: `39daf38` (CI on `650641e` + `39daf38`) · Environment: CachyOS Linux 7.3.6 x86_64, Wayland (UI UAT via XWayland) · Rust 1.100.1 · Node 26.14.0
Workflow: Backend → Frontend → QA, performed sequentially by one agent. Plan: docs/PHASE_01_PLAN.md. Decisions: ADR 0005.

## 1. Summary
- **Storage:** migration 0002 makes `workspaces.root_path` nullable (table rebuild) and adds `connection_profiles` (one per provider) and `agent_sessions`. An active session blocks workspace removal (`CONFLICT`). Startup reconciliation marks leftover sessions INTERRUPTED.
- **Providers:** capability registry with explicit `unknown`; launch spec as an argv array built by the adapter; executable trust policy with a launch-time fingerprint re-check.
- **Session supervisor:** persisted state machine; per-session threads; bounded output with ack-based backpressure; bounded input (`INPUT_BUSY`); 1 MiB scrollback with re-attach; SIGTERM → grace → SIGKILL to the process group; process-group cleanup when the leader exits; bounded shutdown on app exit.
- **IPC:**
  - 14 typed commands. The demo command is removed, and nothing accepts argv, a path to execute, or a cwd.
  - Output travels as raw binary frames; state and exit events are JSON.
  - New error codes: `CONFLICT`, `EXECUTABLE_UNTRUSTED`, `EXECUTABLE_CHANGED`, `INPUT_BUSY`, `NOT_RUNNING`.
- **UI (minimal):** confirm or re-confirm the executable and show capabilities on Overview; workspaces with an optional folder; Sessions page to pick a workspace and provider, start/stop, and a terminal that acks output.

## 2. Files
- **Added:**
  - `crates/orkivo-core/migrations/0002_profiles_sessions.sql`
  - `crates/orkivo-core/src/session.rs`
  - `docs/PHASE_01_PLAN.md`, `docs/PHASE_01_REPORT.md`
  - `docs/adr/0005-session-engine-and-executable-trust.md`
- **Modified:**
  - `Cargo.lock`: adds the `rustix` edge only; no new crates.
  - `crates/orkivo-core/{Cargo.toml, src/lib.rs, src/provider.rs, src/pty.rs, src/storage.rs}`
  - `apps/desktop/src-tauri/src/lib.rs`
  - `apps/desktop/src/{ipc.ts, App.tsx, Terminal.tsx, App.test.tsx}`
  - `docs/adr/0004-pty-and-ipc-surface.md`: status line only.
- **Dependencies:** core gains `rustix` 1 (`process` feature, Unix only, already in the lockfile) and `tokio` 1 (`rt`, already in the tree via sqlx/tauri). No frontend dependency changes.

## 3. Exit gate (ROADMAP Phase 01)
| Criterion | Status | Evidence |
|---|---|---|
| Workspace and connection profiles | PASS | `storage::tests` (workspace without folder, Phase 00 DB upgrade, one profile per provider); UI UAT 1–2 |
| Capability registry | PASS | `capabilities_are_explicit_and_argv_has_no_extra_args`; IPC contract checks `ptyLaunch: supported` and `structuredChat: unknown` |
| Lifecycle and cancellation | PASS (Linux) | `lifecycle_unicode_exit_code_and_persistence`, `stop_escalates_and_leaves_no_orphans` (child ignores SIGTERM and has a grandchild), `session_lifecycle_and_reconciliation`; UI UAT 5–9 |
| Bounded PTY output | PASS (Linux) | `output_is_bounded_without_acks_and_resumes_with_acks`: with no acks, delivered output stays ≤ 64 KiB window + 1 chunk and the child is held; with acks, 8 MiB completes. UI UAT 10: 5 MB through the real UI ack path in 505 ms |
| Cross-session responsiveness | PASS (Linux) | `stalled_session_does_not_block_another`: a session that never reads stdin returns `INPUT_BUSY` without blocking (all writes < 1 s), while a second session echoes within 2 s |
| Executable trust | PASS (Linux) | `trust_rejects_unsafe_files`, `trust_detects_replacement_and_symlink_swap`, `start_rejects_unlaunchable_inputs`; UI UAT 11–12 |
| Native cleanup tests | PASS (Linux) | Unit cleanup tests above, plus UI UAT 7–9 (window close, SIGKILL of the app): 0 leftover processes |
| CI on the candidate SHA | PASS | Run 47584977872 on `650641e`: Linux PASS, macOS PASS, Windows FAIL (clippy: `pid` field unused on Windows). Fixed in `39daf38` (cfg(unix) gate, 2 lines); run 47585275674 on `39daf38` with `platforms=windows`: PASS. Linux/macOS not re-run for the 2-line Unix-neutral change |
| macOS native | WAIVED (human decision 2026-12-06) | Mac mini unavailable. CI macOS (Unix tests) PASS; does not substitute for native UAT. Carry forward to Phase 02 |
| Windows | Deferred (builds and tests PASS in CI) | No native UAT, no ConPTY/job-object cleanup; Windows trust policy deferred |

## 4. Commands and results (Linux, working tree on `545cdd2`)
| Command | Result |
|---|---|
| `cargo fmt --all --check` | PASS |
| `cargo clippy --workspace --all-targets --locked -- -D warnings` | PASS |
| `cargo test --workspace --locked` | PASS: 24 tests (22 core + 2 IPC). Repeated 5× before the event fix and 3× after, 0 failures |
| `npm run typecheck` / `lint` / `test` / `build` | PASS (5 Vitest tests) |
| `npm audit` | PASS, 0 vulnerabilities |
| `cargo audit` | PASS: 0 vulnerabilities; RUSTSEC-2026-0543 (`chrono` unmaintained, transitive) unchanged |
| `cargo tree -p orkivo-core -e normal \| grep tauri` | 0 matches (core stays Tauri-free) |

## 5. UI UAT (native webview, debug build, fake CLI)
- **Method:** same as Phase 00 §9. WebKit remote inspector for DOM actions; libX11 via ctypes for real window resize, window close and screenshots under XWayland.
- **Isolation:** a fake `claude` script placed first on PATH (decision 4: no real provider CLI), with a fresh data dir and a test folder.

| # | Check | Result |
|---|---|---|
| 1 | Confirm executable on Overview | PASS: canonical path of the fake CLI stored and shown |
| 2 | Create workspace with folder | PASS |
| 3 | Start session; runs in the workspace folder | PASS: banner `FAKE-CLI ready in …/p1uat/folder` |
| 4 | Unicode input | PASS: `echo: héllo 日本 \| size: 34 119` |
| 5 | Real OS window resize reaches the PTY | PASS: 21 80 after `XResizeWindow` 900×560 (screenshot checked) |
| 6 | Stop | PASS: `Exited (signal Terminated)` |
| 7 | `exit` → code 0 | **FAIL, then fixed, then PASS.** First run showed "code unknown": serde `rename_all` does not rename struct-variant fields, so `exit_code` was sent instead of `exitCode`. Fixed with `rename_all_fields`, and a JSON contract test was added (`session_event_json_contract`) |
| 8 | Window close (`WM_DELETE_WINDOW`) with a running session | PASS: app exited, 0 fake-CLI processes left, all sessions stored as EXITED with `ended_at` |
| 9 | SIGKILL of the app with a running session | PASS: 0 processes left (kernel SIGHUP); record RUNNING → INTERRUPTED on next launch |
| 10 | 5 MB flood through the UI ack path | PASS: completed in 505 ms. Main-process RSS peaked at 181 MiB (debug build, main process only; not a release measurement) |
| 11 | Executable replaced after confirmation | PASS: start refused with "executable changed since it was confirmed"; nothing launched |
| 12 | World-writable executable | PASS: confirmation refused (`file is writable by others…`); after fixing the mode and re-confirming, start/stop work |
| 13 | Physical keyboard input | NOT RUN (XTest blocked by the compositor; synthetic DOM input only) |

## 6. Findings
| Severity | Finding | Status |
|---|---|---|
| Medium | Exit event field names did not match the TS contract (UAT 7) | Fixed in this phase, contract test added |
| Medium | Real provider CLIs have never been launched by Orkivo (by decision 4) | Phase 02 native UAT |
| Low | Any metadata change (including `chmod`) requires re-confirming the executable | Accepted (conservative) |
| Low | Script launchers: interpreter not covered by trust (`codex` → `node`) | Documented in ADR 0005 |
| Low | Processes that call `setsid` escape process-group cleanup | Documented; Linux cgroups are a later option |
| Low | Signal kills are stored as exit code 1; the signal name is only in the event | Documented |
| Low | UI does not re-attach after a webview reload (backend `attach_session` exists and is tested) | Phase 02 UI |
| Low | Windows `pid` dead-code lint failed CI (same class as Phase 00) | Fixed in `39daf38`; installing the Windows target locally for `cargo check` would catch this earlier |

## 7. Phase 01 gate status
**CLOSED (2026-12-06).** macOS native UAT waived by the human. All automated gates PASS on Linux, macOS and Windows CI. Phase 02 is not started and needs separate approval.

Carry-forward to Phase 02: native UAT with real `claude`/`codex` (Linux, then macOS), UI re-attach after reload, Windows ConPTY/job-object cleanup and trust policy, interpreter coverage for script launchers.
