# Orkivo — Phase 00 / Sprint 01 Report

Date: 2026-12-05 · Environment: CachyOS Linux 7.3.6, x86_64, Wayland + XWayland · Rust 1.100.1 · Node 26.14.0 / npm 12.2.3 · WebKitGTK 4.1
Workflow: Backend → Frontend → QA, performed **sequentially by one agent** (no delegation used). No commit, push or remote changes. The directory is not a git repository; `git init` was not run because it needs your approval.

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
| ORK-003 | Initialize repository | PASS, with a note | Existing files preserved (only README edited). Scaffold generated in a temp dir and merged. `git init` NOT RUN (awaiting approval) |
| ORK-004 | Scaffold Tauri React TS | PASS | `npm run tauri build -- --no-bundle` built; the release binary launched and stayed up with WebKit processes; DB created and migrated |
| ORK-005 | Tailwind/shadcn | PASS | `npm run build` passes; shadcn primitives built on @base-ui/react |
| ORK-006 | Minimal app shell | PASS (automated) / visual UAT pending | Sidebar, empty states, theme toggle; Vitest checks there are no fake metrics |
| ORK-007 | Cargo workspace | PASS | `cargo tree -p orkivo-core` has no tauri |
| ORK-008 | SQLite spike | PASS | `storage::tests` (temp DB, migration, CRUD, reopen, validation, user files survive delete) |
| ORK-009 | Typed IPC spike | PASS (request/result) / event path: manual UAT pending | Rust `typed_ipc_request_result_and_error_contract` (Tauri mock runtime, real handlers) + Vitest mocked-IPC tests. The Channel event stream has no automated test |
| ORK-010 | Provider detection | PASS | Fixture tests: found+version, missing, non-executable, version failure → unknown. Real machine: both CLIs found via `list_providers` |
| ORK-011 | Interactive PTY spike | PASS (core, Linux) / UI terminal UAT pending | Tests: Unicode input/output, exit code 7, resize seen by `stty size`, cancel kills the background grandchild (no orphan), input validation |
| ORK-012 | Lint/test/CI | PASS locally / CI NOT RUN | All local gates pass. The workflow has never run (no remote, no push authorized) |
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
| `cargo audit` | NOT RUN: cargo-audit is not installed (global install needs approval) |
| Installer bundles (deb/rpm/AppImage) | NOT RUN: out of Phase 00 scope |

Provider tests use fake shell-script CLIs. No paid inference and no credential access. The IPC smoke test calls the real `claude --version` / `codex --version` if they are installed.

## 6. Platform compatibility
| Platform | Build | Tests | Native UAT |
|---|---|---|---|
| Linux x86_64 (CachyOS) | PASS | PASS | NOT RUN (interactive check by human) |
| macOS ARM64 (Mac mini M2) | NOT RUN | NOT RUN | NOT RUN |
| Windows x64 | NOT RUN | NOT RUN | NOT RUN. PTY demo intentionally returns an error on non-Unix; ConPTY untested |
| macOS Intel | NOT RUN | NOT RUN | NOT RUN |

CI includes macOS and Windows jobs, but a passing CI run will not substitute for native UAT. PTY tests are `cfg(unix)` and do not run on Windows.

## 7. Known issues and limitations
- **Memory:** app + WebKit child processes measured 463 MiB summed RSS (about 6 s after launch). The PRD target is ≤150 MiB. Summed RSS double-counts shared pages, so this needs a PSS-based measurement (`smem`) before any conclusion. Currently **not demonstrated**. Cold start was not timed.
- No backpressure on PTY output (Tauri Channel is unbounded). Bytes are serialized as JSON number arrays (inefficient).
- The session-map mutex is held during PTY writes. A child that never reads stdin could stall other session commands.
- Unix cancel uses `kill(1)` via an argv array (marked `shortcut:` in code). Windows has no job-object tree kill.
- Rename uses `window.prompt`. Behaviour in WebKitGTK/WKWebView is unverified.
- The workspace folder path is a text field. No native folder picker yet (it would need a dialog plugin, Phase 02).
- No tracing/logging yet. Errors return core messages; storage errors may include SQLite text (no secrets are stored).
- Placeholder Tauri icons. The frontend bundle is 500+ kB.
- `--version` timeout path (5 s kill) has no automated test.

## 8. Security findings
| Severity | Finding |
|---|---|
| Critical / High | None found |
| Medium | Unbounded PTY output channel (memory DoS from a noisy child). Phase 01 CORE-04 |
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

## 10. Phase 00 acceptance criteria (ROADMAP exit gate)
| Criterion | Status |
|---|---|
| Tauri IPC | PASS (request/result automated). Event stream: native UAT pending |
| SQLite | PASS |
| Provider detection | PASS |
| Real PTY spike | PASS on Linux (automated). UI path pending UAT |
| CI | PASS locally. GitHub run NOT RUN |
| Documented OS results | Linux done. macOS/Windows NOT RUN |

**Gate: not yet passable. It needs human native UAT (§9) on Linux and macOS, plus your decisions below.**

## 11. Recommended next steps (needs your approval)
1. Run the §9 UAT on CachyOS and the Mac mini M2. Record the results here.
2. Approve `git init` + first commit, and optionally a remote, so CI can run.
3. Approve `cargo install cargo-audit` (or run it yourself) for the Rust advisory check.
4. Decide on a memory measurement method (PSS) for the 150 MiB target.
5. Then authorize Phase 01, starting with CORE-04 (PTY supervisor with bounded buffering and backpressure, Windows job objects) and CORE-02 (provider capability contract with executable identity checks).
