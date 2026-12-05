# Orkivo — Phase 00 / Sprint 01 Report

Date: 2026-12-05 · Environment: CachyOS Linux 7.3.6, x86_64, Wayland + XWayland · Rust 1.100.1 · Node 26.14.0 / npm 12.2.3 · WebKitGTK 4.1
Workflow: Backend → Frontend → QA, performed **sequentially by one agent** (no delegation used). After human approval, the repo was initialized and pushed to `github.com/egin10/orkivo` (private) on 2026-12-05.

## 1. Implementation summary
- Cargo workspace with `crates/orkivo-core`, which has no Tauri dependency (`cargo tree` confirms), and `apps/desktop/src-tauri`.
- Core: SQLx/SQLite migration + workspace CRUD with input validation; Claude Code / Codex CLI detection (PATH plus `--version`, timeout, bounded output); a portable-pty session with input, resize, exit code and process-group cancel.
- Tauri 2.13 shell: 9 typed commands, a `Channel` output stream, stable error codes, `core:default` capability only, restrictive CSP, and sessions cancelled on app exit.
- React 19 + Vite 8 + strict TS + Tailwind 4 + shadcn (button/input/card/badge): sidebar with all PRD sections, light/dark theme, honest empty states (no metrics), provider overview, workspace CRUD, and an xterm.js demo terminal.
- Lint/test/build tooling, a GitHub Actions matrix (pinned SHAs, not yet run), ADRs 0001–0004, and a README with setup instructions.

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
| ORK-012 | Lint/test/CI | PASS | Local gates pass; CI run 47544572097 green on Linux, macOS, Windows after two Windows fixes (§5) |
| ORK-013 | Native UAT | NOT RUN (human) | See §9 |

## 5. Test commands and results (Linux x86_64, 2026-12-05)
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
| `npm run tauri build -- --no-bundle` | PASS (release, 2m46s) |
| Launch smoke (release binary, isolated `XDG_DATA_HOME`) | PASS: process up after 6 s, `_sqlx_migrations` version 1 applied |
| `cargo audit` | BLOCKED: installing cargo-audit was denied by the agent permission guard. Human can run `cargo install cargo-audit --locked` |
| GitHub CI run 47542598086 (commit 064fb25) | ubuntu-24.04 PASS · macos-15 PASS · windows-2025 FAIL (clippy: `SessionEvent`, `next_session_id`, `pty` import unused on non-Unix) |
| GitHub CI run 47543397222 (commit 8ee145a) | ubuntu PASS · macos PASS · windows FAIL (IPC test used `tauri://localhost`; Windows origin is `http://tauri.localhost`) |
| GitHub CI run 47544572097 (commit 4cc88d3) | **ubuntu-24.04 PASS · macos-15 PASS · windows-2025 PASS** |
| Installer bundles (deb/rpm/AppImage) | NOT RUN: out of Phase 00 scope |

Provider tests use fake shell-script CLIs. No paid inference and no credential access. The IPC smoke test calls the real `claude --version` / `codex --version` if they are installed.

## 6. Platform compatibility
| Platform | Build | Tests | Native UAT |
|---|---|---|---|
| Linux x86_64 (CachyOS) | PASS | PASS | NOT RUN (interactive check by human) |
| macOS ARM64 (Mac mini M2) | CI PASS (macos-15 runner, Apple silicon) | CI PASS (PTY tests included) | NOT RUN |
| Windows x64 | CI PASS (windows-2025) | CI PASS (storage + IPC tests; PTY tests are Unix-only, so not run) | NOT RUN. PTY demo intentionally returns an error on non-Unix; ConPTY untested |
| macOS Intel | NOT RUN | NOT RUN | NOT RUN |

CI includes macOS and Windows jobs, but a passing CI run will not substitute for native UAT. PTY tests are `cfg(unix)` and do not run on Windows.

## 7. Known issues and limitations
- **Memory:** 8 s after launch, idle, Overview page. PSS from `/proc/<pid>/smaps_rollup`, summed over the app and its children: orkivo-desktop 101.0 MiB + WebKitWebProcess 170.6 MiB + WebKitNetworkProcess 35.2 MiB = **306.8 MiB**. The PRD target is ≤150 MiB, so it is **FAIL against the target** (the PRD calls it a target, not a guarantee). The earlier summed-RSS figure was 463 MiB.
- **Cold start:** release binary, launch until the Overview's first IPC call runs `claude --version`, measured with a timestamping stand-in `claude` placed first on PATH and a fresh data dir per run. 6 runs: 307, 326, 321, 301, 320, 320 ms (median ~320 ms). That is **PASS against the ≤3 s target**, with a caveat: the OS page cache was warm, so a first launch after reboot was not measured.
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
| Low | CSP `style-src 'unsafe-inline'` (xterm/UI inline styles). Scripts stay `'self'`-only |
| Low | No Windows process-tree kill |
| Info | Retracted during the run: I briefly flagged shadcn's `cn` npm dependency as unrelated. It is shadcn-ui's own package (repo shadcn-ui/cn). Generated code restored unchanged |

Controls verified: no generic shell/filesystem IPC; argv arrays only; input size and row/col bounds; workspace deletion never touches files (tested); only the `core:default` capability; no credential/config reads; no network calls from app code; no telemetry.

## 9. Pending native UAT (human)
On CachyOS, run `cd apps/desktop && npm run tauri dev`, then check:
1. Window renders and sidebar navigation works.
2. Dark/light toggle persists after restart.
3. Overview shows Claude Code 2.1.337 and Codex 2.54.4 (or "Not found").
4. Create, rename and remove a workspace. The folder contents stay unchanged, and the list survives a restart.
5. Sessions → Start demo session: typing echoes, Unicode works, resizing the window changes the reported `stty size`, Cancel ends it with an exit status, typing `exit` exits with code 0.
6. Quitting with a running session leaves no `sh` orphan (`pgrep -f "Orkivo PTY demo"`).

Repeat on Mac mini M2. Windows is pending (ConPTY work needed first).

## 10. Phase 00 acceptance criteria (ROADMAP exit gate, revised 2026-12-06)
| Criterion | Status |
|---|---|
| Candidate SHA verified in CI | PASS for code at `4cc88d3` (run 47544572097, Linux/macOS/Windows). The final candidate SHA (after this report and the `ci.yml` change) needs one manual `workflow_dispatch` run |
| Native Linux UAT | NOT RUN (human, §9) |
| Native macOS UAT | NOT RUN (human, §9) |
| Release-build memory | Measured: 306.8 MiB PSS. FAIL vs the 150 MiB target (§7) |
| Release-build cold start | Measured: ~320 ms. PASS vs the 3 s target, warm cache (§7) |
| Dependency audit status | npm audit PASS. cargo audit BLOCKED (not installed) |
| Windows PTY / process-tree cleanup | Not implemented. Proposed as **deferred**: Windows is outside the alpha platform scope |
| Spikes: IPC, SQLite, detection, PTY | PASS (automated, Linux; PTY also in macOS CI) |

**Gate: not yet passable. It needs native UAT on Linux and macOS, a cargo audit result or your approved deferral, a CI run on the final SHA, and your decision on the memory target.**

## 11. Recommended next steps (needs your approval)
1. Run the §9 UAT on CachyOS and the Mac mini M2. Record the results here.
2. Approve `cargo install cargo-audit` (or run it yourself) for the Rust advisory check.
3. Decide whether the 150 MiB idle target stays (measured 306.8 MiB PSS) or gets revised.
4. Optionally approve deferring Windows PTY/process-tree cleanup (ROADMAP allows this when Windows is outside alpha scope).
5. Then authorize Phase 01 (Shared Core and Provider Engine). Its listed gates cover the open items here: bounded PTY output/backpressure, cross-session responsiveness (session-lock contention), and executable trust for detected CLIs.
