# ADR 0007: Structured chat via the Anthropic Messages API, OS credential store

Status: Accepted for Phase 03 (pending human review) · Date: 2026-12-06

## Context
Phase 03 needs one official structured integration using an API key the pilot owns. The CSP allows only IPC, so network calls happen in Rust. Before this phase the tree had no HTTP/TLS client and no credential store. Codex app-server was evaluated and not adopted (Phase 03 report, F1).

## Decision
- **Provider: the Anthropic Messages API**, called with raw HTTP from `orkivo-core` (`anthropic.rs`), because there is no official Rust SDK.
  - Request: `POST /v1/messages` with `stream: true`, `max_tokens: 64000` and `output_config.effort: "medium"`. Thinking is not configured: it cannot be turned off on this model, and the model decides how much to think.
  - Headers: `x-api-key`, `anthropic-version: 2026-10-21`, `anthropic-beta: server-side-fallback-2026-07-01`, and `fallbacks: "default"` in the body.
  - Model: `claude-opus-5-5`, stored per conversation.
  - Request shapes were taken from the official docs and the `claude-api` reference, not from memory.
- **SSE parsing: our own small parser.** It handles CRLF, split chunks and multi-line `data`, with a 1 MiB event cap. Events handled:
  - `message_start`: model and input tokens.
  - `content_block_start` with type `fallback`: the model that took over.
  - `content_block_delta` with `text_delta`.
  - `message_delta`: stop reason, refusal category, output tokens.
  - `message_stop`.
  - `error`.

  `ping`, thinking deltas and anything unknown are ignored.
- **History is sent as text.** Earlier assistant turns are replayed as text only, without thinking blocks, so no prefix check applies. Consecutive same-role turns are merged. FAILED, REFUSED and INTERRUPTED replies are skipped; CANCELLED partial replies are kept.
- **Refusal.** On `stop_reason: "refusal"` the partial text is discarded, as the provider docs say, and the message is stored as REFUSED with the category.
- **Cancel.** A `CancellationToken` per conversation drops the HTTP stream. The partial text is stored as CANCELLED, and the UI says that tokens already generated may still be billed. There is one turn per conversation; a second one gets `BUSY`.
- **Attachments are references.**
  - `preview_attachment` returns the exact UTF-8 content (at most 1 MiB), the canonical path and its SHA-256.
  - The UI shows that content and the destination, and sends only the approved hash.
  - Every request re-reads every attachment in the history and compares hashes. A mismatch or a missing file fails with `ATTACHMENT_CHANGED` before any network call.
  - `reapprove_attachment` records a new approval after a new preview.
  - When a conversation is loaded, each attachment is reported as `ok`, `changed` or `missing`, so history stays readable.
- **Credentials: `keyring` 4.2 (v1 API).** It uses Secret Service over zbus on Linux, Keychain on macOS and Credential Manager on Windows, with one entry (`dev.orkivo.desktop` / `anthropic-api-key`).
  - IPC is write-only: `set_api_key`, `has_api_key`, `delete_api_key`.
  - Errors never format the keyring error, because `BadEncoding` would carry the secret's bytes.
  - If the store is unavailable, the result is `CREDENTIAL_STORE_UNAVAILABLE`. There is no plaintext fallback.
- **HTTP: `reqwest` 0.13** with `default-features = false` and the features `rustls`, `stream` and `json`.
  - It uses rustls with aws-lc-rs and the platform certificate verifier, with no OpenSSL or native-tls.
  - Timeouts: 15 s to connect and 300 s between reads. The API sends `ping` events, so a long silence means a dead connection.
- **Endpoint override.** Release builds always use `https://api.anthropic.com`. Debug builds honour `ORKIVO_ANTHROPIC_BASE_URL`, so UAT can run against a local fake server.
- **No `connection_profiles` change.** The plan proposed an `anthropicApi` profile kind. A conversation now records `provider = 'anthropicApi'`, and the key is a single keyring entry, so the profile table rebuild was unnecessary.

## Alternatives rejected
- **Codex app-server:** it needs ChatGPT login rather than a pilot API key, and runs an external daemon (F1).
- **A generic SSE crate:** the format we need is about 30 lines to parse.
- **`native-tls`:** it would add OpenSSL on Linux.
- **Storing the key in SQLite or a file:** ARCHITECTURE forbids a silent insecure fallback.
- **Copying documents into the database:** the PRD requires references.

## Consequences
- `Cargo.lock` gains 76 crate names, all target platforms counted: rustls, aws-lc-rs/aws-lc-sys, zbus/secret-service with their async stack, and the macOS/Windows keyring backends. `quinn` appears in the lockfile only as an optional reqwest dependency and is not built.
  - `cargo audit`: no vulnerabilities, 4 "unmaintained" warnings (`chrono`, `zbus_names`, `zvariant`, `zvariant_derive`).
  - Nothing was removed or downgraded.
- `aws-lc-sys` compiles C code. It built on Linux without cmake, and on Windows and macOS in CI run 47597564242.
- A crash mid-stream leaves the reply empty and INTERRUPTED, because partial text is persisted only when the turn ends (`shortcut:`-level limit, see the report).
- A conversation whose attachment file is missing cannot continue; the UI says to start a new conversation.
