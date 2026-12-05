# Orkivo — Architecture

Status: Proposed | Version: 0.1

## Decisions
Rust core + Tauri 2 desktop, React frontend, SQLite local store. Modular monolith, no cloud dependency for MVP. New repository separate from an external CLI; integration via explicit executable adapter if useful and licensed. No rewrite by default. Cargo workspace with modules first, extract crates only when meaningful.

```mermaid
flowchart TD
 UI[React UI] --> IPC[Tauri typed commands and events]
 IPC --> APP[Application services]
 APP --> WS[Workspace and profile service]
 APP --> SESSION[Session supervisor]
 SESSION --> ADAPTER[Provider adapters]
 ADAPTER --> PTY[OS PTY / ConPTY]
 PTY --> CLI[Provider-native CLI]
 APP --> DB[(SQLite)]
 APP --> KEY[OS credential store]
 APP --> EXT[Extension registry]
 APP --> USAGE[Local usage adapters]
```

## Proposed layout
```
orkivo/
  apps/desktop/{src,src-tauri}/
  crates/orkivo-core/src/{workspace,provider,session,storage,security,extension,usage}/
  docs/adr/
  tests/fixtures/
  .github/workflows/
  Cargo.toml
  Cargo.lock
  AGENTS.md
  CLAUDE.md
```
Start with desktop and one core crate. UI depends on typed IPC only; core has no Tauri dependency. No speculative empty crates. Future CLI and Host share core; mobile uses remote/API clients, not desktop PTY.

## Boundaries and contracts
Provider adapter: detect/version, capabilities, validated launch specification, optional auth status, supported resume/usage/config adapters. Unknown capability is explicit. Do not assume all providers support account switching or structured chat. Use native auth; never capture tokens. Resolve executable using OS-aware paths, validate identity and pass argument arrays, not shell interpolation. No arbitrary command IPC.

Workspace service: stable UUID, display name, canonical local directory, optional category/Git metadata. Validate existence/access at launch; directory selection is not a sandbox. Never auto-delete files. Profile service stores references to instructions and capability-specific settings; no plaintext secrets.

Session supervisor: states CREATED -> STARTING -> RUNNING -> STOPPING -> EXITED/FAILED; interrupted records become INTERRUPTED on next startup. Per-session PTY, bounded buffers, sequence numbers, resize, input, cancel, exit code. Use OS process groups/job objects where supported; handle timeouts, concurrent close and child cleanup. Closing app requires explicit policy (MVP stop sessions with confirmation). Do not advertise detached sessions. Concurrent agents writing same folder may conflict; warn, later support explicit isolation/worktrees.

IPC proposed commands: list/create/update/delete_workspace, list_providers, detect_provider, start_session, write_session_input, resize_session, stop_session, list_sessions, list_profiles, save_profile, list_extensions, preview_extension_change, apply_extension_change, get_usage_summary, get_settings, update_settings. Implement incrementally. Typed request/result with stable error code and message; session output streamed as bounded chunks through channels/events with session ID and sequence. Never expose generic shell execution or broad filesystem IPC.

## Data model
| Table | Key fields |
|---|---|
| workspaces | id, name, root_path, category, created_at, updated_at |
| provider_profiles | id, provider_kind, label, config_json (nonsecret), credential_ref nullable |
| agent_profiles | id, workspace_id nullable, provider_profile_id, name, instructions_ref, options_json |
| agent_sessions | id, workspace_id, provider_profile_id, agent_profile_id nullable, state, started_at, ended_at, exit_code |
| extensions | id, kind, source, version, checksum, install_state, config_scope |
| usage_events | id, provider, session_id nullable, source_event_key, model, token_fields nullable, observed_at, source, coverage |
| app_settings | key, value_json |
| audit_events | id, action, target_type, target_id, outcome, created_at |

UUIDs, UTC timestamps, foreign keys, indexes on session/workspace/time and usage source identity. Unique source event keys scoped by provider/source for idempotency; avoid double-counting overlapping sources. Use migration files and foreign key enforcement. Retention configurable (proposal: usage/session metadata 90 days, audit 90 days); no raw transcript persistence by default. Exact schema subject to Phase 00 review.

## Extension management
Curated manifests describe provider support, source, version, checksum where available, requested permissions, changes and uninstall strategy. Preview and explicit approval before side effects. Stage, validate, backup, apply atomically where feasible, verify, rollback. Do not claim checksum establishes publisher trust; review publisher and distribution mechanism. Preserve user edits; detect concurrent changes. Credentials stay in provider-supported stores. Avoid registry entries that require executing unreviewed remote scripts.

## Security and privacy
Trust boundaries: UI↔IPC, app↔local filesystem/process, app↔provider, future remote host↔client. Tauri least-privilege capabilities, restrictive CSP, no untrusted remote content in privileged webview, validate all IPC input. Treat terminal output and agent-generated files as untrusted; disable unsafe terminal hyperlink/action integration by default. Redact logs; never serialize credentials into events. OS Keychain only when needed; no silent insecure fallback. Provider permissions and actual OS sandboxing determine effective access; prompt policies are not enforcement. Require approval before install/update or destructive Orkivo actions. Do not bypass native provider approvals. No telemetry upload by default.

## Future architecture (not implemented in MVP)
Host: authenticated device pairing, encrypted connection, scoped session access, explicit remote approval and revocation, reconnect, audit, quotas. Start with private Tailscale network for pilot, still authenticate application requests. Cloud: Go modular monolith, PostgreSQL, optional Redis, Nginx; tenant isolation and metadata-only sync, idempotency, retention, billing. Mobile: Tauri 2 feasibility spike; UI/chat/remote controls; native plugins as needed; no local desktop CLI promise. Flow: bounded workflow steps, cancellation and human approval. Marketplace: signed/verified manifests, review, revocation, supply-chain threat model.

## Testing and observability
Unit: adapter args, lifecycle, path validation, migrations, usage deduplication. Integration: fake CLI fixtures, actual PTY resize/input/cancel, malformed data, extension rollback, IPC permission tests. Frontend: component tests and browser UI tests with mocked IPC; native end-to-end separately. Structured redacted logs with correlation IDs, local diagnostics opt-in export. No external service required in CI tests; paid-provider native UAT manual and explicitly recorded.
