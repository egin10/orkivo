# Orkivo — Phase 04 Report: Document Workspace and Simple Mode · Universal Alpha

Date: 2026-12-06 · Base: `18f33b1` · Commit: `6fc79b6` · Environment: CachyOS Linux 7.3.6 x86_64, KDE (UI UAT via XWayland) · Rust 1.100.1 · Node 26.14.0
Workflow: Backend → Frontend → QA, performed sequentially by one agent. Plan and decisions: docs/PHASE_04_PLAN.md (all recommendations approved).

**Status: CLOSED (human decision, 2026-12-06)**, with the real-API UAT and the researcher pilot waived. The build passes, native UAT passed against a fake API, and CI run 47605413512 passed on all three platforms.

## 1. Summary
- **P4-01 Simple / Advanced mode.**
  - First run opens Simple Mode, which shows Documents, Workspaces and Settings. The mode can be switched in Settings and is stored in local settings.
  - Simple Mode contains no terminal, CLI, Git, PATH or folder wording; a test enforces this. The terminal page is mounted only in Advanced Mode, or while a session started there is still running.
  - Advanced Mode is unchanged.
- **P4-02 Built-in agent profiles.**
  - Three read-only profiles: Summarize, Extract key points, Answer questions.
  - The profile is chosen when a conversation is created and stored on it; migration 0004 adds `conversations.profile`. Unknown ids are rejected.
  - The system prompt stays in the Rust core and is not sent over IPC. Conversations without a profile keep the Phase 03 behaviour (no `system`).
- **P4-03 Save as Markdown.**
  - Saves one reply, or the whole conversation (title, agent, model, turns, document names but not their content).
  - The path comes only from the native save dialog, which also confirms overwrites; the webview never supplies a path.
  - The file is written atomically (temp file in the same folder, fsync, rename), and the export is recorded in `chat_exports`.
- **P4-04 API key onboarding.**
  - In Simple Mode the key card shows four plain steps to get a key from console.anthropic.com.
  - Saving a key checks it with `GET /v1/models?limit=1`. The official docs describe this endpoint as a list of models, so no inference runs.
  - The card stays open with the result: the reason for a rejected key, or "The key works" until a conversation starts.
  - The key is still write-only over IPC.
- **P4-05 Select a missing file again (fixes F3).**
  - A missing attachment offers "Select the file again". The new file goes through the same preview and approval, and the attachment row gets the new path, name and hash.
- **P4-06 Plain-language errors.**
  - `NO_API_KEY`, `CREDENTIAL_STORE_UNAVAILABLE`, `BUSY` and provider errors (401, 403, 429, 5xx/529, network, dropped stream) map to one sentence with one next step. Failed replies in history use the same mapping.

## 2. Files
- **Added:**
  - `crates/orkivo-core/migrations/0004_profiles_exports.sql`
  - `apps/desktop/src/{ApiKey.tsx, ipc.test.ts}`
  - `docs/PHASE_04_PLAN.md`, `docs/PHASE_04_REPORT.md`
- **Modified:**
  - `crates/orkivo-core/src/anthropic.rs` (`check_key`, shared HTTP error handling)
  - `crates/orkivo-core/src/chat.rs` (profiles, re-selection, `to_markdown`, `write_atomic`, `record_export`)
  - `apps/desktop/src-tauri/src/lib.rs` (`check_api_key`, `list_profiles`, `save_markdown`, `create_conversation` with a profile, `reapprove_attachment` with a path; IPC contract test extended)
  - `apps/desktop/src/{App.tsx, Chat.tsx, ipc.ts, App.test.tsx, Chat.test.tsx}`
- **No new dependencies;** `Cargo.lock` and `package-lock.json` are unchanged.
- **Not committed:** `.claude/` and `work/`.

## 3. Deviations from the plan
- The Console link is shown as text, not opened in the browser. Opening it would need the opener plugin, a new dependency.
- The ApiKeyCard moved from `App.tsx` to `ApiKey.tsx` so Chat can embed it. Advanced Mode still shows it on Overview.

## 4. Checks (local, this machine)
| Check | Result |
|---|---|
| `cargo fmt --all --check` | PASS |
| `cargo clippy --workspace --all-targets -- -D warnings` | PASS |
| `cargo test --workspace` | PASS (36 core + 2 desktop) |
| `npm run typecheck`, `npm run lint` | PASS |
| `npx vitest run` | PASS (27) |
| `npm run build` | PASS (existing warning: JS chunk > 500 kB) |
| `git diff --check` | PASS |
| `cargo audit` | PASS (0 vulnerabilities, 4 allowed warnings) |
| CI (GitHub Actions) run 47605413512 on `6fc79b6`, `platforms: all` | PASS (ubuntu-24.04, macos-15, windows-2025) |

New tests cover:
- the key check (endpoint, header, 401 without the key in the error);
- profile validation and the `system` field in the request;
- re-selecting a moved file, and `NOT_FOUND` for an unknown attachment;
- the Markdown formatter (whole conversation and one reply);
- atomic write (overwrite, relative path, missing folder, no temp files left);
- the IPC contract (`list_profiles` without prompts, unknown profile, `save_markdown` validation before any dialog, `check_api_key` without a key);
- Simple Mode wording, mode switch, agent choice, saving, re-selection, the error mapping, and onboarding with both a rejected and a working key.

No provider was called.

## 5. Native UAT (Linux, debug build, fresh data folder, local fake API on 127.0.0.1:18765)
| Step | Result |
|---|---|
| First run opens Simple Mode: Documents, Workspaces, Settings; no terminal/CLI/Git/PATH/folder words on the page | PASS |
| Onboarding steps shown in Documents | PASS |
| A rejected key (fake 401) shows "Anthropic did not accept the API key…" and the card stays open | PASS (after fixing two bugs found here; see the note) |
| A valid dummy key: one `GET /v1/models?limit=1` with the 30-character key; "The key works"; the key is not in the DOM | PASS |
| Create a workspace without a folder field | PASS |
| Task ×3 (repeat use), one per agent: new conversation, approved document, instruction, streamed reply, typed follow-up | PASS: each request carried the agent's `system` and the document; the follow-up replayed the history (3 messages) and streamed into the thread |
| "Save as Markdown" buttons appear on replies and on the conversation | PASS |
| Saving through the native save dialog | NOT RUN: the XDG portal dialog cannot be driven here (the same limit as the picker in Phase 03). Covered by the Rust tests for the formatter and the atomic write |
| Restart with the document moved: Simple Mode kept; all conversations listed; thread restored; "File missing" with "Select the file again" | PASS |
| Selecting the file again through the native picker | NOT RUN (picker not drivable); covered by Rust and UI tests |
| Remove the key from Settings; the key string is not in the data folder, app logs or the fake server log | PASS |
| Database after UAT: `integrity_check` ok, no foreign-key violations; profiles stored per conversation | PASS |
| Real Anthropic API, and a real key from the Console | NOT RUN: **waived** by the human (no key) |
| Researcher pilot (a moderated session) | NOT RUN: **waived** by the human |
| macOS / Windows | NOT RUN |

Notes:
- **Bugs found in UAT and fixed, each with a test:**
  - In Documents, saving a key closed the card before the check finished, so a rejected key's reason was never shown.
  - Once that was fixed, a working key closed the card before "The key works" could be read.
- **The fake API session used dummy keys only.** The document turns were sent through the real IPC with the approved hash, because the native picker cannot be driven. Follow-ups were typed and sent in the UI.
- **The app closed once without any log line** (Vite and the app together), as in Phase 03. It was restarted, and the cause is still unknown.

## 6. Findings
| ID | Severity | Finding | Status |
|---|---|---|---|
| F1 | Medium | Codex app-server outlives Stop | Open (unchanged; Simple Mode hides the terminal) |
| F2 | Low | A crash mid-stream loses the partial reply text | Accepted (`shortcut:`) |
| F3 | Low | A conversation with a missing attachment cannot continue | **Fixed** (P4-05) |
| F5 | Low | JS bundle > 500 kB | Carried over |
| F6 | Low | The app (with Vite) closed once during UAT with no log | Open: not reproduced; watch in pilot |
| F7 | Low | A saved but rejected key still counts as "saved": sends then fail with the 401 message that points to Settings | Accepted: the reason is shown each time |

No critical or high findings.

## 7. Gate
| Criterion | Status |
|---|---|
| A researcher completes the document workflow without Git or terminal knowledge | PASS in Simple Mode against the fake API; **pilot NOT RUN** |
| Saves Markdown | PASS (code and tests); native dialog NOT RUN |
| Restores history after restart | PASS |
| Validate repeat use | PASS (3 tasks, scripted); real repeat use with a pilot NOT RUN |
| Validate API key onboarding | PASS against the fake API; **real key NOT RUN** |

**Decision (human, 2026-12-06):** the real-API UAT and the researcher pilot are waived, and Phase 04 is closed. Before Universal Alpha is offered to pilots:
- check the key step and one real turn with a real key;
- run one moderated session with a researcher;
- save through the native dialog once on a desktop where it can be used.

**Next:** Phase 05 needs separate approval.
