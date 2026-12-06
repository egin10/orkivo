# Orkivo — Phase 03 Report: Structured Agent and Chat Engine

Date: 2026-12-06 · Base: `8971e4f` · Commits: `e0761b5`, `e5cdaa5` (Codex: Terminal/Chat and History tabs) · Environment: CachyOS Linux 7.3.6 x86_64, KDE (UI UAT via XWayland) · Rust 1.100.1 · Node 26.14.0
Workflow: Backend → Frontend → QA, performed sequentially by one agent. Plan and decisions: docs/PHASE_03_PLAN.md (all recommendations approved). Design: ADR 0007.

**Status: CLOSED (human decision, 2026-12-06)**, with the real-API UAT waived: the pilot has no Anthropic API key. Committed and pushed; CI run 47597564242 passed on all three platforms.

## 1. Summary
- **P3-01 Dependencies.**
  - `reqwest` 0.13 (rustls, no OpenSSL) and `keyring` 4.2 were added; `serde_json`, `sha2`, `futures-util` and `tokio-util` were already in the lockfile.
  - `cargo audit`: 0 vulnerabilities, 4 "unmaintained" warnings (`chrono`, `zbus_names`, `zvariant`, `zvariant_derive`).
  - The lockfile gains 76 crate names, with nothing removed or downgraded. See ADR 0007.
- **P3-02 Credential store.**
  - Write-only IPC (`set_api_key`, `has_api_key`, `delete_api_key`).
  - Errors return `CREDENTIAL_STORE_UNAVAILABLE`; there is no plaintext fallback.
  - Checked natively against KDE's Secret Service.
- **P3-03 Storage.**
  - Migration 0003 adds `conversations`, `chat_messages` and `chat_attachments`.
  - On startup, replies still marked STREAMING become INTERRUPTED.
  - Upgrading a Phase 02 database passed.
- **P3-04 Messages client.**
  - Streaming over raw HTTP with our own SSE parser.
  - Handles stop reasons, refusal (with category), server-side fallback (`fallbacks: "default"`), HTTP and stream errors (including the request id), and cancellation.
- **P3-05 Attachments.**
  - Preview of the exact UTF-8 content (≤ 1 MiB) plus a SHA-256.
  - Every request re-checks every attachment in the history and blocks before any network call if a file changed or is missing. Changed files can be re-approved.
- **P3-06 UI.**
  - New Chat page (workspace → conversations → thread → composer) and an Anthropic API card on Overview.
  - The approval dialog shows the content and the destination; replies stream with Stop; state badges show icon + text.
  - Output is rendered as plain text. A streaming turn survives navigation.
- **P3-08 F1 evaluation.** See §6.

## 2. Files
- **Added:**
  - `crates/orkivo-core/src/{anthropic.rs, chat.rs, secrets.rs}`
  - `crates/orkivo-core/migrations/0003_chat.sql`
  - `apps/desktop/src/{Chat.tsx, Chat.test.tsx}`
  - `docs/PHASE_03_PLAN.md`, `docs/PHASE_03_REPORT.md`, `docs/adr/0007-structured-chat-anthropic-api.md`
- **Modified:**
  - `crates/orkivo-core/{Cargo.toml, src/lib.rs (error codes), src/storage.rs (pool visible to the crate)}`
  - `apps/desktop/src-tauri/src/lib.rs` (11 commands, state, exit cancels turns, IPC contract test)
  - `apps/desktop/src/{ipc.ts, App.tsx, App.test.tsx}`
  - `Cargo.lock`
- **Not committed:** `.claude/` and `work/` (not created by this phase).

## 3. Deviations from the plan
- **No `connection_profiles` rebuild.** Each conversation records `provider = 'anthropicApi'`, and the key is a single keyring entry.
- **Partial text is saved only when a turn ends.** A crash leaves an empty INTERRUPTED reply. This is marked `shortcut:` in `chat.rs`.
- **A missing attachment cannot be re-approved,** because there is nothing to hash. The UI says "Start a new conversation to continue."

## 4. Checks (local, this machine)
| Check | Result |
|---|---|
| `cargo fmt --all --check` | PASS |
| `cargo clippy --workspace --all-targets -- -D warnings` | PASS |
| `cargo test --workspace` | PASS (33 core + 2 desktop) |
| `npm run typecheck`, `npm run lint` | PASS |
| `npx vitest run` | PASS (18) |
| `npm run build` | PASS (existing warning: JS chunk > 500 kB) |
| `git diff --check` | PASS |
| `cargo audit` | PASS (0 vulnerabilities, 4 unmaintained warnings) |
| CI (GitHub Actions) run 47597564242 on `e5cdaa5`, `platforms: all` | PASS (ubuntu-24.04, macos-15, windows-2025) |

The Rust tests use a loopback fake server only. They cover:
- split chunks, CRLF, `ping`, `error` events and mid-stream disconnects;
- 401 and 429 bodies, checking that the key never appears in an error;
- refusal and fallback;
- cancelling a stalled stream;
- document replay and hash blocking, re-approval, a missing file, and INTERRUPTED reconciliation;
- one turn per conversation.

No provider was called.

## 5. Native UAT (Linux, debug build against a local fake API on 127.0.0.1)
| Step | Result |
|---|---|
| Save a dummy key (not a real credential) in the real Secret Service; the field clears and the key is not in the DOM | PASS |
| The key is read from the store at send time (the fake server saw a 30-character `x-api-key`) | PASS |
| Request headers and body match the docs (`anthropic-version 2026-10-21`, fallback beta, `claude-opus-5-5`, effort `medium`, `max_tokens 64000`, text `document` block) | PASS |
| A document turn completes and the conversation renders it (attachment "approved") | PASS (sent through the real IPC; see the note below) |
| Streaming via the UI; navigating away and back mid-stream, the reply kept growing | PASS |
| Stop: the connection dropped (the server logged a disconnect); partial text kept and marked "Stopped"; billing hint shown | PASS |
| File changed: send blocked with no network call; reason shown; "File changed" plus "Review again" opens the approval dialog with the new content; "Approve again", then the next request carries the new content | PASS (after fixing a bug where the reason disappeared when the history reloaded; a test was added) |
| Force-kill mid-stream, restart: history reopens; the reply is INTERRUPTED; the deleted file shows "File missing" | PASS |
| Remove key: `has_api_key` is false; the key string is absent from the DB, app logs and server log | PASS |
| Upgrade a Phase 02 DB (1 workspace, 4 sessions, 2 profiles) to migration 3; integrity and FK checks OK | PASS |
| Idle memory, release built with `tauri build --no-bundle`, 3 runs: 233, 236 and 317 MiB (target ≤ 350) | PASS (wide spread; see the note) |
| Native file picker (`pick_attachment`) | NOT RUN: the XDG portal dialog cannot be driven here (XTest is blocked, and `invoke` cannot be stubbed). The same approval dialog was tested through "Review again". |
| Real Anthropic API (decision 3) | NOT RUN: **waived** by the human (no API key available) |
| macOS / Windows | NOT RUN |

Notes:
- Port 8765 belonged to another program on this machine, so the fake server used 18765.
- Correction: an earlier memory run (258–268 MiB) used a binary from `cargo build --release`. That build has no embedded frontend and showed a "Could not connect to localhost" page, so those numbers are invalid and were replaced. The memory table in the Phase 02 report should be re-checked the same way; it is not re-measured here.
- A UAT window started from the same binary closed during the memory runs. The cause was not found.

## 6. F1 evaluation: Codex app-server as a structured adapter (P3-08, no code)
- **Auth.** It uses the Codex CLI's own login (ChatGPT account or its own key handling). Orkivo would not hold the credential, which fits "native login", but this is not a pilot-owned API key as the Phase 03 gate requires.
- **Process ownership.** The app-server is a daemon that Codex starts and reuses, and its children (for example MCP servers started in the workspace) are not in Orkivo's process tree. Stop and exit cleanup therefore cannot be guaranteed by Orkivo. That is the same F1 risk that was found in Phase 02.
- **Cancellation and billing.** Both depend on the app-server's protocol and on the subscription. They cannot be tested without spending that account's quota.
- **Recommendation.** Keep Codex in the terminal (PTY) path for now. Revisit a structured Codex adapter only once Orkivo can own the app-server's lifetime, for example by launching a dedicated instance in its own process group and verifying cleanup. F1 stays open.

## 7. Findings
| ID | Severity | Finding | Status |
|---|---|---|---|
| F1 | Medium | Codex app-server outlives Stop | Open (§6) |
| F2 | Low | A crash mid-stream loses the partial reply text | Accepted (`shortcut:`) |
| F3 | Low | A conversation with a missing attachment cannot continue | Accepted (UI explains it) |
| F4 | Low | `aws-lc-sys` (C build) not yet verified on Windows and macOS CI | Resolved: CI run 47597564242 built on all three platforms |
| F5 | Low | JS bundle > 500 kB | Carried over |

No critical or high findings.

## 8. Gate
| Criterion | Status |
|---|---|
| One official structured integration with a pilot-owned key | PASS against the fake API; real API **waived** |
| Send an approved local document | PASS (fake API) |
| Stream a response | PASS (fake API) |
| Cancel a turn | PASS (fake API) |
| Reopen history | PASS |

**Decision (human, 2026-12-06):** the real-API UAT is waived and Phase 03 is closed. Run the real-API check before Chat is announced to pilots.

**Considered for a later phase (not authorized):**
- Claude Code headless with a claude.ai subscription: not allowed for third-party products without Anthropic's approval (code.claude.com legal and Agent SDK pages).
- Multiple Claude Code accounts in Sessions through a `CLAUDE_CONFIG_DIR` per profile.
- Console sign-in (`ant auth login`) as an alternative to pasting a key; this needs an ADR and explicit permission to read another tool's credential.

**Next:** Phase 04 needs separate approval.
