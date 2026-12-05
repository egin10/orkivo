# Orkivo — Phase 01 Plan: Shared Core and Provider Engine

Status: Approved 2026-12-06 · Base: `545cdd2` (Phase 00 closed)

Exit gate (ROADMAP): workspace and connection profiles, capability registry, lifecycle and cancellation, bounded PTY output, cross-session responsiveness, executable trust, native cleanup tests.

Out of scope: Developer Alpha UI (Phase 02), structured chat (Phase 03), profiles/MCP/usage (Phase 05), Windows PTY (deferred).

## Decisions (human, 2026-12-06)
1. Signals: `rustix` (safe API; already in Cargo.lock transitively). Replaces the `kill(1)` shortcut.
2. Executable fingerprint: file metadata (dev, inode, size, mtime, ctime). No hashing dependency.
3. Memory investigation stays a separate task before Developer Alpha (not Phase 01).
4. Native UAT with the real `claude`/`codex` CLIs is deferred to Phase 02. Phase 01 uses fake CLIs only, including UI UAT.

## Work items
| ID | Item | Evidence |
|---|---|---|
| P1-01 | Typed contracts (Rust + TS DTOs, error codes, session states/events) | Contract review |
| P1-02 | Migration 0002: nullable `workspaces.root_path`; `connection_profiles` (one per provider); `agent_sessions` | Upgrade test from a populated Phase 00 DB |
| P1-03 | Capability registry (explicit `unknown`) and adapter launch spec (argv array, no UI-supplied args) | Unit tests |
| P1-04 | Executable trust: canonical path; regular executable file; file and ancestors owned by user/root and not group/world-writable (root-owned sticky dirs allowed); user confirms once; fingerprint re-checked at launch (`EXECUTABLE_CHANGED`) | Tests: writable, swapped, replaced, non-executable |
| P1-05 | Session supervisor: persisted state machine; INTERRUPTED reconciliation on startup | Transition and reconciliation tests |
| P1-06 | Bounded output + backpressure: bounded reader channel, ack window, bounded scrollback for reattach, binary output frames | Flooding fake CLI stays within the bound |
| P1-07 | No cross-session lock: per-session handles, per-session writer thread, bounded input queue (`INPUT_BUSY`) | Stalled session does not delay another |
| P1-08 | Cancellation: SIGTERM process group → grace → SIGKILL; bounded cancel on app exit | No orphans incl. TERM-ignoring child and grandchildren |
| P1-09 | IPC for the above; demo command removed | IPC contract tests |
| P1-10 | Minimal UI: confirm executable, start a session for a workspace, terminal with acks | Vitest + inspector-driven UAT with fake CLI |
| P1-11 | QA gate, ADR, `PHASE_01_REPORT.md`, one CI run on the candidate SHA (approval required) | Report |

Real agents may only run after P1-04, P1-06 and P1-07 pass.
