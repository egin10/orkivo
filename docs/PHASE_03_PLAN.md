# Phase 03 Plan: Structured Agent and Chat Engine

For current product scope and acceptance gates, see the [roadmap](ROADMAP.md) and [ADR 0013](adr/0013-open-source-provider-profiles.md).

Status: Approved (all recommendations, 2026-12-06) · Date: 2026-12-06 · Base: `8971e4f`

## Exit gate (ROADMAP)
Prove one official structured integration with a pilot-owned API key. Send an approved local document, stream a response, cancel a turn, and reopen history.

Out of scope here (Phase 04 / Universal Alpha): saving results as Markdown, Simple Mode polish, built-in agent profiles, the researcher journey without terminal knowledge, multiple profiles, usage dashboards.

## Constraints that shape the design
- **PRD privacy:**
  - Attachments are referenced, not copied.
  - The destination and the content to be sent are shown before transmission, and the user approves explicitly.
  - Changed or missing files need a new approval.
  - History stays local and stays readable if the file disappears.
- **ARCHITECTURE:**
  - Secrets live in the OS credential store, never in events, logs or exports.
  - There is no silent insecure fallback.
  - Structured messages are kept separate from PTY bytes.
  - The CSP stays restrictive.
- **AGENTS.md:**
  - No paid AI calls without authorization.
  - CI and automated tests never call a provider.
- **F1 (Phase 02):** the Codex app-server is a daemon outside Orkivo's control. It is evaluated here, not adopted (see decision 1).

## Proposed design
- **Integration: Anthropic Messages API.**
  - `POST https://api.anthropic.com/v1/messages` with `stream: true`, called from the Rust core. The webview never sees the key or talks to the network, so the CSP is unchanged.
  - There is no official Rust SDK, so this uses raw HTTP, as the official guidance says for unsupported languages.
  - Headers: `x-api-key`, `anthropic-version: 2026-10-21`, `content-type: application/json`.
  - SSE events handled:
    - `message_start`, `content_block_start`, `content_block_stop`, `message_stop`.
    - `content_block_delta` with `text_delta`.
    - `message_delta`, which carries `stop_reason` and `usage`.
    - `ping`, and `error`.
  - `stop_reason` values handled: `end_turn`, `max_tokens`, and `refusal` (shown as "declined by the provider", with the category).
- **Model.**
  - Default `claude-opus-5-5`.
  - Thinking cannot be disabled on this model, and its effort defaults to `medium`, so the request sets `output_config.effort` explicitly (proposed: `medium`).
  - Thinking text is not displayed. The UI shows "Thinking…" until the first text delta.
  - The server-side refusal fallback (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`) is enabled by default. The user can turn it off.
- **Document input.**
  - One UTF-8 text file per message (`.txt`, `.md`, `.csv`; ≤ 1 MiB, validated in Rust).
  - Sent as a `document` content block with a plain-text source. The exact field shape is verified against the live docs before implementation (P3-04).
- **Approval flow.**
  - The user picks a file. Rust reads it, hashes it (SHA-256) and returns a preview: name, size, hash, first lines.
  - It also shows the destination: "Anthropic API (api.anthropic.com) using profile X".
  - On approval, Rust records `(path, sha256, size, approved_at)`.
  - Every send, including replays of earlier turns, re-reads the file and checks the hash. A mismatch or missing file blocks the send and asks for a new pick or approval; history stays readable either way.
- **Cancel.**
  - Each turn runs as a tokio task with a cancellation token.
  - Cancel drops the HTTP stream and keeps the partial text, marked as "Cancelled".
  - Tokens generated before the disconnect may still be billed. The UI says so in one line.
- **Credentials.**
  - The `keyring` crate: Secret Service on Linux, Keychain on macOS.
  - IPC is write-only: `set_api_key`, `has_api_key`, `delete_api_key`. No command ever returns the key.
  - If the credential store is unavailable, the result is a clear `CREDENTIAL_STORE_UNAVAILABLE` error. There is no plaintext fallback.
- **Storage (migration 0003).**
  - `connection_profiles` accepts the provider kind `anthropicApi` (table rebuild for the CHECK constraint). It holds a `credential_ref` (keyring entry name), never the key.
  - New `conversations` table: id, workspace_id, profile_id, model, title, created_at.
  - New `messages` table: id, conversation_id, role, text, state (`STREAMING`/`COMPLETE`/`CANCELLED`/`FAILED`/`INTERRUPTED`), stop_reason, input/output tokens, created_at.
  - New `attachments` table: id, message_id, path, sha256, size, approved_at.
  - Streaming messages left over after a crash become INTERRUPTED at startup, as sessions do.
- **IPC.** New commands:
  - `list_conversations`, `create_conversation`, `get_conversation`.
  - `preview_attachment`.
  - `send_message`: conversation id, text and optional approved attachment ids. Output arrives through a Channel of JSON deltas with a sequence number.
  - `cancel_turn`.
  - The key commands above.

  No command accepts a URL, headers or a model string outside an allowlist.
- **UI.**
  - A new "Chat" page in the sidebar, next to Sessions, scoped to a workspace.
  - Conversation list, message thread, composer, "Attach document…", and an approval dialog in the existing Dialog style.
  - Streaming text, a Stop button during a turn, and state badges.
  - The API key form lives on Overview, in a new Anthropic API card.
  - Messages render as plain text with preserved whitespace. No HTML or Markdown rendering yet, because model output is treated as untrusted.

## Work items
| ID | Owner | Task | Acceptance |
|---|---|---|---|
| P3-01 | Backend | Dependency check and ADR 0007: `reqwest` (rustls, stream; no native-tls) and `keyring`. Lockfile diff reviewed (no downgrades), `cargo audit` | ADR + clean audit; no OpenSSL |
| P3-02 | Backend | Credential store wrapper + write-only IPC; error when the store is missing | Unit tests with a mock store; native check on KDE (Secret Service) |
| P3-03 | Backend | Migration 0003 + store methods + INTERRUPTED reconciliation | Upgrade test from a Phase 02 DB; CRUD tests |
| P3-04 | Backend | Messages client: request builder, SSE parser (own small parser, no extra crate), stop reasons, refusal, errors (401/429/529/overloaded, network), cancellation | Tests against a **local fake SSE server** (loopback TCP), including split chunks, `ping`, `error` events, a mid-stream disconnect, and cancel. No provider calls |
| P3-05 | Backend | Attachment preview/approval/hash re-check | Tests: changed file blocks the send, missing file keeps history, size and UTF-8 limits |
| P3-06 | Frontend | Chat page, approval dialog, streaming render with acks not needed (bounded deltas), Stop, history reopen, Anthropic API card | Vitest with mocked IPC; keyboard and contrast as in Phase 02 |
| P3-07 | QA | Native UAT against the fake server (debug build, base URL set only in test builds), then a real-API UAT (decision 3) | Report with PASS/FAIL/NOT RUN; memory check against ≤ 350 MiB |
| P3-08 | QA | F1 evaluation note: the Codex app-server as a later structured adapter (auth, daemon ownership, cancellation, billing); no code | Section in the report |

Order: P3-01 → P3-02/03 → P3-04/05 → P3-06 → P3-07/08.

## Decisions needed (my recommendation first)
1. **Integration for Phase 03.**
   - Recommended: the Anthropic Messages API with the pilot's own API key. It is official, documented, billed to the pilot, and its process and cancellation stay inside Orkivo.
   - Alternative: the Codex app-server. It uses ChatGPT login, not an API key, and runs as an external daemon (F1); it is evaluated only (P3-08).
2. **New dependencies.**
   - Recommended: `reqwest` (rustls-tls, stream features only) and `keyring` (native backends only).
   - Both are needed: there is no HTTP/TLS client or credential store in the tree today.
3. **Real-API UAT (paid).**
   - Recommended: you enter your own key in the app; I never see it. You then authorize me to send **at most 3 short turns** through the UI: one with a small test document, one cancelled mid-stream, one plain follow-up. Expected cost is a few cents.
   - Alternative: you run those 3 steps yourself and I record the results.
   - Automated tests and CI never call the API.
4. **Model and effort.**
   - Recommended: `claude-opus-5-5` at effort `medium` (the model default), with refusal fallback on.
   - A model selector (Opus 5.5 / Sonnet 5.5 / Haiku 5.5) is out of scope unless you want it now; the cost choice is yours.
5. **Credential store unavailable** (e.g. no Secret Service):
   - Recommended: block with a clear message, as ARCHITECTURE requires.
   - An environment-variable key for development only, never persisted, is possible, but I do not recommend it.

## Rules
- No commit, push or CI without approval.
- No paid calls without the approval in decision 3.
- No key in logs, events, exports, the DB or fixtures.
- Phase 03 stops at its gate. Phase 04 needs separate approval.
