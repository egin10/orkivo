# Orkivo — Phase 06 Report: Stabilization · Public Beta

Date: 2026-12-06 · Base: `39e1100` · Environment: CachyOS Linux 7.3.6 x86_64, KDE Wayland (app via XWayland) · Rust 1.100.1 · Node 26.14.0
Workflow: Backend → Frontend → QA, performed sequentially by one agent. Plan: docs/PHASE_06_PLAN.md (all recommendations approved).

**Status: CLOSED (human decision, 2026-12-06).** The `.deb` install test and the keyboard-only run are waived. The Linux x64 Beta candidate is built and checked here. macOS is BLOCKED; a `.deb` install, a keyboard-only run and the full two-hour soak were NOT RUN.

## 1. Summary
| ID | Result |
|---|---|
| P6-01 Delete a conversation | **Done.** A Delete button in History, with a confirmation that says documents and saved files stay. Refused while a reply is streaming (`BUSY`) |
| P6-02 Privacy page | **Done.** Settings shows what is stored (with the data folder path), what is sent to Anthropic and what Anthropic keeps, plus two actions: **Export all history** (one Markdown file per conversation, written to a new folder inside the one the user picks, so nothing is overwritten) and **Delete all Orkivo data** (all records and the saved key, after typing DELETE; refused while a session or reply runs; the app then returns to first-run) |
| P6-03 Accessibility pass | **Partly done.** Static audit: icon-only buttons have labels, there is a visible focus ring, fields have labels, dialogs come from Base UI (focus trap, Escape, focus returned). Keyboard-only native run: NOT RUN (no input tool on Wayland here). Contrast was not measured |
| P6-04 F1 fix | **Done (Linux).** On exit or Stop, every process in the agent's session is killed, not just its process group. A new test puts a child in its own group: it is orphaned without the fix and gone with it. On macOS the step lists pids with `ps` and checks each one's session with `getsid` (the first try, `pgrep -s`, failed in CI); the test PASSES on macOS CI, native macOS UAT still BLOCKED. Windows stays deferred |
| P6-05 Soak | **Partly done.** Release build idle for 65 min (planned 2 h; stopped early on request to continue): no crash, no error in the log, no memory growth. See §5 |
| P6-06 Linux installers | **Done.** `.deb` (6.1 MiB) and AppImage (111 MiB) build. The AppImage runs from a fresh data folder and stops cleanly. The `.deb` contents and metadata were checked but **not installed** (Arch host, no dpkg). README has install and uninstall steps, including what data stays. CI job `bundle-linux` builds both on manual runs and uploads them as an artifact |
| P6-07 macOS ARM64 | **BLOCKED** (no Mac, no Apple Developer account) |
| P6-08 Release QA | Local gates PASS; native UAT PASS (§4); CI PASS on all three platforms (§3) |

## 2. Files
- **Core:**
  - `crates/orkivo-core/src/chat.rs`: `delete_conversation`, `all_markdown`, `file_stem`, `write_export`, `Turns::is_idle`.
  - `crates/orkivo-core/src/storage.rs`: `delete_all`.
  - `crates/orkivo-core/src/pty.rs`: `kill_session`.
  - `crates/orkivo-core/src/session.rs`: calls `kill_session`.
- **IPC:** `apps/desktop/src-tauri/src/lib.rs`: `delete_conversation`, `data_folder`, `export_all_history`, `delete_all_data`. `save_markdown` now uses `file_stem`.
- **UI:**
  - `apps/desktop/src/Privacy.tsx` (new), `App.tsx`, `Chat.tsx` (`DeleteConversation`), `ipc.ts`.
  - Tests: `Privacy.test.tsx` (new), `Chat.test.tsx`.
- **Other:** `.github/workflows/ci.yml` (`bundle-linux` job, `actions/upload-artifact` pinned to v7.0.2 by SHA), `README.md` (install and uninstall), `docs/PHASE_06_PLAN.md`, `docs/PHASE_06_REPORT.md`.
- **No new crates or npm packages, no migration.** The Tauri bundler downloaded its AppImage tools (`linuxdeploy`, `AppRun`) from GitHub into its cache on the first AppImage build. This is Tauri's documented behaviour, not a project dependency.

**Also in this commit (written by a separate Codex session, included on the human's instruction):** a read-only workspace inspector (`crates/orkivo-core/src/workspace_inspector.rs`: bounded folder listing and Git status/diff via argument arrays; tokio `io-util` and `process` features, no new crate) with its UI (`Office.tsx`, `Workbench.tsx`, `WorkspaceDrawers.tsx`, `components/ui/history-drawer.tsx`) and edits to `App.tsx`, `App.test.tsx`, `Terminal.tsx`, `index.css` and desktop `lib.rs`. That work was not reviewed in depth in this phase; it passes the combined gates below.

## 3. Checks (local)
| Check | Result |
|---|---|
| `cargo fmt --all --check`, `cargo clippy … -D warnings` | PASS |
| `cargo test --workspace` | PASS (41 core + 2 desktop, combined tree) |
| `npm run typecheck`, `npm run lint` | PASS |
| `npx vitest run` | PASS (36, combined tree) |
| `npm run build` | PASS (existing warning: JS chunk > 500 kB) |
| `git diff --check` | PASS |
| `cargo audit` | PASS (0 vulnerabilities, the same 4 allowed warnings) |
| `npm run tauri build -- --bundles deb,appimage` | PASS |
| CI run 47643177346 on `35b7269`, `platforms: all` | PASS (ubuntu-24.04, macos-15, windows-2025, bundle-linux; artifact `orkivo-linux-x64`, 86 MiB). Earlier runs 47632393950 and 47641142929 FAILED on macOS (session-wide kill), fixed in `92ff606` and `35b7269` |

New tests cover:
- the session-wide kill (verified to fail without the fix);
- conversation deletion: cascade, `NOT_FOUND`, user files untouched;
- export: a new folder each time, never reused, absolute path required;
- "delete all": refused while a session is active, everything else removed, files untouched;
- IPC: delete, `data_folder`, and "delete all" with the wrong and the right confirmation word, including the key being removed;
- UI: the delete confirmation, the Privacy text, export status, and the typed confirmation followed by the reset to first run.

## 4. Native UAT (Linux)
**Debug build, fresh data folder, local fake API, dummy key:**

| Step | Result |
|---|---|
| Two conversations with replies through the fake API | PASS |
| Usage shown on the reply and in the header ("42 in · 14 out … Not a bill.") | PASS |
| Delete one conversation from History: the confirmation says files stay; only the other conversation remains | PASS |
| Settings → Privacy: all three statements and both actions shown; the data folder path shown | PASS |
| "Delete everything" disabled until DELETE is typed; afterwards no workspaces, no key, Simple Mode, first-run screen | PASS |
| Export all history through the native folder picker | NOT RUN (portal dialog not drivable, as in earlier phases); covered by Rust tests |
| Keyboard-only run | NOT RUN |

Note: Settings in Simple Mode contains the words "terminal" and "CLI" in the Mode description, which explains what Advanced adds (Phase 04 text, intentional). The Privacy card has none.

**Release AppImage, fresh data folder:** the app and its WebKit processes start, the database is created (`integrity_check` ok, 4 migrations), and SIGTERM leaves no process behind. PASS.

**`.deb`:** package `orkivo` 0.0.1 amd64, depends on `libwebkit2gtk-4.1-0` and `libgtk-3-0`. It installs `/usr/bin/orkivo-desktop`, a `.desktop` entry and icons. Install and uninstall: NOT RUN (Arch host).

## 5. Soak (P6-05)
- **Setup:** release build, idle, fresh data folder, total PSS sampled every 5 minutes for 65 minutes.
- **Stability:** no crash, no error lines, clean stop. F6 was not reproduced.
- **Memory: no figure is valid against the 350 MiB target.** Two measurement problems:
  - **Double count.** The sampler counted the app process twice: it added `pgrep -g` output, which includes the leader, to the leader itself.
  - **Swap.** The system moved idle pages to zram, and PSS leaves out swapped pages.
- **What the samples show:**
  - Totals fell from 451 MiB (5 min) to 53 MiB (65 min), but these include the double count and exclude swapped pages.
  - At 65 minutes, the correct figure (PSS + SwapPss, no double count) was 191 MiB: 77 MiB resident and 114 MiB swapped.
  - There is no sign of growth.
- **Re-measured** (release build, fresh data folder, idle, 3 processes counted once, PSS + SwapPss, 4 samples over 3.5 min): **323–326 MiB, within the 350 MiB target**, with no swap, flat, and a clean stop.

## 6. Findings
| ID | Severity | Finding | Status |
|---|---|---|---|
| F1 | Medium | Agent processes outliving Stop | **Fixed on Linux; test PASSES on macOS CI** (session-wide kill). Native macOS untested; a process that calls `setsid` itself is still out of reach. Windows deferred |
| F5 | Low | JS bundle > 500 kB | Carried over |
| F6 | Low | Unexplained app close (Phase 04) | Not reproduced in 65 min idle soak or UAT |
| F8 | Low | Codex app-server network calls without a login | Carried over (no adapter built) |
| F9 | Low | Soak memory figures were not comparable with the PRD target (sampler double count, zram) | **Resolved**: the corrected re-measurement is 323–326 MiB idle (≤ 350 MiB) |
| F10 | Low | `.deb` not install-tested; macOS and Windows not validated | Open; Beta advertises Linux x64 only, AppImage verified |

No critical or high findings.

## 7. Gate
| Criterion | Status |
|---|---|
| Both modes stable on advertised platforms (Linux x64) | PASS for what ran (UAT, 65 min soak); full 2 h soak NOT RUN |
| Native UAT | PASS on Linux; macOS BLOCKED |
| Privacy controls | PASS |
| Export and deletion | PASS (the native folder picker step NOT RUN) |
| Verified installers | AppImage PASS; `.deb` built and inspected, install NOT RUN; unsigned |

**Decision (human, 2026-12-06):** the `.deb` install/uninstall and the keyboard-only pass are waived (NOT RUN), and Phase 06 is closed. Carried forward:
- the `.deb` install test, the keyboard-only pass and the full two-hour soak stay open as F10 and P6-03 follow-ups;
- P6-07 (macOS ARM64 native UAT, signing) stays BLOCKED until a Mac and an Apple Developer account are available.

**Next:** no tag or release without separate approval. Phase 07 planning approved.
