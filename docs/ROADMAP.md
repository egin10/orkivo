# Orkivo — Delivery Roadmap

Status: Agreed product direction and proposed delivery sequence. Phase plans and reports preserve the evidence and scope recorded at the time. Each subsequent phase requires explicit human authorization.

| Phase | Milestone | Outcome / exit gate |
|---|---|---|
| 00 | Technical Foundation and Validation | Candidate SHA verified in CI, native Linux and macOS UAT, release-build memory and cold-start measurements, dependency audit status |
| 01 | Shared Core and Provider Engine | Workspace and connection profiles, capability registry, lifecycle and cancellation, bounded PTY output, cross-session responsiveness, executable trust, native cleanup tests |
| 02 | Workspace and Terminal · Developer Alpha | Launch an installed Claude Code or Codex CLI, interact in a terminal, end the session cleanly, reopen workspace and session metadata. |
| 03 | Structured Agent and Chat Engine (historical) | Dropped from current scope by ADR 0010 |
| 04 | Document Workspace · Universal Alpha (historical) | Dropped from current scope by ADR 0010 |
| 05 | Core Accounts, Skills, and Plugins | Native profile isolation and installed inventory grouped by provider and account. See the gates below |
| 06 | Stabilization · Public Beta | The developer workspace is stable on advertised platforms. Native UAT, privacy controls, export and deletion, and verified installers. Account and extension claims require native evidence |
| 07 | Orkivo Host | Evaluate remote monitoring and control of sessions on user-owned machines through a private-network pilot |
| 08 | Orkivo Cloud | Evaluate optional sync, team administration, and paid pilots |
| 09 | Orkivo Flow | Evaluate bounded workflows with cancellation and human approvals |
| 10 | Orkivo Hub | Ship local export/import for skills, plugin configurations, and connection templates, then evaluate a curated catalog that distributes the same packages |

Later milestones depend on demonstrated demand. Phase numbers describe sequence and carry no calendar commitment.

## Core Accounts and Installed Extensions

1. Validate Claude Code with two local logins in separate profile directories. Validate Codex CLI over PTY next. Start both profiles concurrently, confirm the selected identity after restart and resume, and verify that re-login, logout and unregister affect only the target profile as applicable. Confirm that changing the default affects only future launches.
2. Validate both Skills and Plugins views against the provider's installed state for those profiles. Exercise different installations, shared scope, a verified empty profile, and failed or unsupported inventory. Confirm that imports alone do not appear as installed.
3. Verify read-only preview, explicit hook approval, targeted apply, inventory refresh and per-profile results after partial failure. Confirm retry and protection of personal extensions.
4. Validate the supported flow with and without external CLI where applicable. Publish a provider and platform capability matrix based on native evidence.

Orkivo is MIT-licensed. Review third-party redistribution rights before the first public release and obtain explicit approval for remote visibility changes or publication.

## Phase 10 / Orkivo Hub

1. Ship skill package export/import first. Users can share a package directly and import it locally without an Orkivo account. Preview the instructions, included files, version, and compatible providers. On conflicts, offer to keep a copy or explicitly replace the installed version.
2. Add plugin and MCP configuration packages. Preview the source, version, command, and requested permissions before import. Import stores the reviewed configuration. Installation and activation each require explicit approval.
3. Share connection profiles as templates containing a label, provider, and shareable settings. On import, the recipient selects an existing local profile or creates one using the provider's official login or API-key flow. Account identity and model selection are separate.
4. Reuse the package format for curated Hub distribution. Packages exclude API keys, login tokens, provider login directories, chat history, and private local paths. Recipients configure their own secrets locally.

Exit evidence: export and import across separate installations, verify reviewed contents and conflict behavior, bind an imported template to a local connection, verify secrets and private paths are excluded, and verify plugin import triggers no execution.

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
