# Orkivo — Delivery Roadmap

Status: Agreed product direction and proposed delivery sequence. Phase 00 remains open. Each subsequent phase requires explicit human authorization.

| Phase | Milestone | Outcome / exit gate |
|---|---|---|
| 00 | Technical Foundation and Validation | Candidate SHA verified in CI, native Linux and macOS UAT, release-build memory and cold-start measurements, dependency audit status |
| 01 | Shared Core and Provider Engine | Workspace and connection profiles, capability registry, lifecycle and cancellation, bounded PTY output, cross-session responsiveness, executable trust, native cleanup tests |
| 02 | Workspace and Terminal · Developer Alpha | Launch an installed Claude Code or Codex CLI, interact in a terminal, end the session cleanly, reopen workspace and session metadata. One active connection profile per provider is sufficient |
| 03 | Structured Agent and Chat Engine | Prove one official structured integration with a pilot-owned API key. Send an approved local document, stream a response, cancel a turn, and reopen history |
| 04 | Document Workspace and Simple Mode · Universal Alpha | A researcher completes the document workflow without Git or terminal knowledge, saves Markdown, and restores history after restart. Validate repeat use and API key onboarding |
| 05 | Agent Profiles, MCP, Skills, and Usage | Add capabilities backed by pilot needs. Evaluate multiple connections per provider, starting with Codex, and validate an additional structured adapter before promising broader Simple Mode coverage |
| 06 | Stabilization · Public Beta | Both modes are stable on advertised platforms. Native UAT, privacy controls, export and deletion, and verified installers |
| 07 | Orkivo Host | Evaluate remote monitoring and control of sessions on user-owned machines through a private-network pilot |
| 08 | Orkivo Cloud | Evaluate optional sync, team administration, and paid pilots |
| 09 | Orkivo Flow | Evaluate bounded workflows with cancellation and human approvals |
| 10 | Orkivo Hub | Evaluate a curated catalog of profiles, templates, skills, and integrations |

Later milestones depend on demonstrated demand. Phase numbers describe sequence and carry no calendar commitment.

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

## Phase 00 closure and CI

Use the actual candidate SHA when recording CI results and run native UAT on Linux and macOS. Record Windows PTY and process-tree cleanup as deferred if Windows is outside the alpha platform scope. Run comparable release-build memory and cold-start measurements and report the results against the existing PRD targets. Record audit results or the exact blocker and any explicitly approved deferral. Track backpressure, lock contention, and executable trust as Phase 01 gates before real-agent execution.

Run local checks during iteration and reuse CI evidence for the candidate SHA where available. Every push requires explicit human approval.

## Release process
Plan -> backend/frontend implementation -> QA -> human review -> native UAT -> authorized commit/release. Record commands, outcomes, test count, OS/architecture, skipped tests and unresolved issues. PASS only with evidence; mark NOT RUN or BLOCKED otherwise. No git commit/push/merge/tag/release without explicit human approval. Stop on critical security/data-loss issue. Maintain changelog and ADRs as implementation evolves.
