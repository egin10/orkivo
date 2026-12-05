# Orkivo — Delivery Roadmap

Status: Proposed. Estimates are active engineering weeks, not calendar commitments. P0 required; P1 deferrable; P2 future. Do not start next phase without human approval.

| Phase | Release | Active weeks | Outcome / exit gate |
|---|---|---:|---|
| 00 | 0.0.1 | 1 | Foundation + feasibility: Tauri IPC, SQLite, provider detection, real PTY spike, CI, documented OS results |
| 01 | 0.1.0 | 2 | Core: workspace CRUD, adapters, session supervisor, persistence, cleanup integration tests |
| 02 | 0.2.0 | 3 | Desktop alpha: onboarding, workspace UI, agent selection, terminal tabs and session management |
| 03 | 0.3.0 | 3 | Profiles, curated MCP/skills, supported local usage, rollback and privacy checks |
| 04 | 0.4.0 | 2 | Native validated installers, docs, security review, beta pilot |
| 05 | 0.5.0 | 4 | Universal chat and document workspace via supported structured APIs |
| 06 | 0.6.0 | 4 | Host runtime, secure remote pairing/control, private-network pilot |
| 07 | 0.7.0 | 5 | Optional cloud, team, sync, paid pilot and billing |
| 08 | 0.8.0 | 4 | Android/iOS remote controller and chat; platform feasibility and review |
| 09 | 1.0.0 candidate | 6–8 | Bounded orchestration and curated marketplace; security and commercial validation |

MVP 11 active weeks; full proposed sequence 34–36 active weeks, excluding contingency and customer validation delays. For a solo part-time developer, calendar duration may be substantially longer. Versions are proposed, not promised.

## Sprint 01 / Phase 00
| ID | Task | Owner | Acceptance / evidence |
|---|---|---|---|
| ORK-001 | Review PRD and scope | Human + Backend | Approved decisions and out-of-scope recorded |
| ORK-002 | Review architecture/stack | Backend | ADRs, dependency/platform verification |
| ORK-003 | Initialize repository | Backend | Existing files preserved; no remote or commit without approval |
| ORK-004 | Scaffold Tauri React TS | Frontend + Backend | Native dev shell starts |
| ORK-005 | Tailwind/shadcn setup | Frontend | Build passes; accessible primitives |
| ORK-006 | Minimal app shell | Frontend | Sidebar, empty states, theme; no fake production metrics |
| ORK-007 | Cargo workspace | Backend | Core crate independent of Tauri |
| ORK-008 | SQLite spike | Backend | Temp DB migration and CRUD test |
| ORK-009 | Typed IPC spike | Backend + Frontend | Request/result and event smoke test |
| ORK-010 | Provider detection spike | Backend | Claude/Codex found/missing fixtures; no auth capture |
| ORK-011 | Interactive PTY spike | Backend + Frontend | Input/output/resize/exit/cancel; no orphan in supported test |
| ORK-012 | Lint/test/CI | QA | Commands documented; clean baseline or explicit blockers |
| ORK-013 | Native UAT | QA + Human | Linux/macOS results; Windows explicitly pending if unavailable |

Dependencies: 001–002 before scaffolding; 004/007 before 008–011; 012 can run alongside implementation; 013 last. Phase 00 uses disposable spikes where appropriate, not full feature implementation. Check actual repo and OS before selecting paths or commands.

## Subsequent backlog
Phase 01: CORE-01 workspace persistence; CORE-02 provider capability contract; CORE-03 session state machine; CORE-04 PTY supervisor; CORE-05 crash reconciliation; CORE-06 typed errors/events. Gate: fixture integration tests and native lifecycle tests.
Phase 02: UI-01 onboarding; UI-02 workspace CRUD; UI-03 provider view; UI-04 terminal tabs; UI-05 session controls; UI-06 settings; UI-07 splits (P1). Gate: complete primary journey without manual DB edits.
Phase 03: EXT-01 profiles; EXT-02 reviewed manifest; EXT-03 preview/install/rollback; EXT-04 skills; USG-01 usage adapter; USG-02 summary/export. Gate: accurate supported metrics, no credentials/transcripts exported.
Phase 04: REL-01 platform builds; REL-02 installer and uninstall; REL-03 signing/update threat model; REL-04 privacy/license docs; REL-05 pilot feedback. Gate: no critical issues and native UAT per advertised platform.

## Release process
Plan -> backend/frontend implementation -> QA -> human review -> native UAT -> authorized commit/release. Record commands, outcomes, test count, OS/architecture, skipped tests and unresolved issues. PASS only with evidence; mark NOT RUN or BLOCKED otherwise. No git commit/push/merge/tag/release without explicit human approval. Stop on critical security/data-loss issue. Maintain changelog and ADRs as implementation evolves.
