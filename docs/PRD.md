# Orkivo — Product Requirements Document

Status: Proposed baseline | Version: 0.1 | 2026-12-05

## Vision
Every AI. Every Agent. One Workspace. Orkivo is a local-first, multi-provider AI agent workspace for work, business and everyday life. Developer-first, not developer-only. Orkivo manages existing agents; it is not an LLM provider or an account reseller.

## Users and problem
Primary: individual developers and small engineering teams using multiple CLI agents, folders, MCP servers and skills. Secondary: researchers, content creators, analysts and business users who need a visual interface. Their problems are fragmented configuration, scattered sessions, difficult setup and limited visibility into usage. Validate willingness to pay through interviews and actual recurring use, not download counts alone.

## Product principles
- Local-first: no Orkivo account or cloud required for desktop MVP; online providers still require internet and their own authentication.
- Provider-neutral: explicit capability detection; no promises of feature parity.
- Privacy by default: no outbound product telemetry by default; no credential, prompt, source code or terminal output uploads.
- User control: explicit install/update consent, visible process state, cancellation and review of permissions.
- General-purpose workspace: folder may be a repository, document collection or ordinary directory; Git optional.

## MVP scope (P0 unless marked)
| ID | Requirement | Acceptance |
|---|---|---|
| FR-01 | First-run onboarding | Detect supported installed providers; show missing/incompatible status and actionable instructions; no forced login |
| FR-02 | Workspace CRUD | Create, rename, open and remove workspace metadata; selecting a folder never modifies it; deleting workspace never deletes user files |
| FR-03 | Provider management | Detect Claude Code and Codex CLI, show executable/version; launch with provider-native auth; explicit install/update only via reviewed supported methods (P1 if feasibility fails) |
| FR-04 | Session runtime | Launch real PTY in selected folder; stream input/output, resize, cancel and show exit code; prevent orphaned process tree where OS permits |
| FR-05 | Terminal workspace | Tabs, independent sessions, keyboard input, ANSI rendering; horizontal/vertical split (P1 if needed) |
| FR-06 | Session metadata | Persist workspace/provider/start/end/status; restore workspace after restart, never claim running session survives process exit |
| FR-07 | Agent profiles | Name, provider, instructions and optional supported skill/MCP configuration; reject unsupported options visibly |
| FR-08 | Curated extensions | Inspect, install, update/remove approved MCP and skill entries; show source, version, permission, backup and rollback; no arbitrary remote scripts |
| FR-09 | Local usage | Show supported token/session metrics, source, freshness and coverage; unknown != zero; separate API-equivalent cost from actual invoice; quota optional |
| FR-10 | Settings | Theme, terminal preferences, data location/retention, export/delete local metadata |
| FR-11 | Release | Native verified Linux x64 and macOS ARM64 first; Windows x64 and macOS Intel after native verification; install/uninstall documentation |

## Main journeys
1. Install desktop → detect provider → authenticate via native provider → create workspace → start session → interact → end session → view metadata.
2. Create profile → choose supported provider → preview instructions/permissions → launch in workspace.
3. Inspect extension → review source and changes → approve installation → verify → rollback if needed.
4. Open usage → filter by provider/workspace/date → inspect data coverage → export metadata.

## UX
Sidebar: Overview, Workspaces, Sessions, AI Agents, Usage, MCP Tools, Skills, Settings. First run emphasizes creating a workspace. Empty/error/loading/offline states required. Desktop keyboard navigation, readable contrast, dark/light mode, accessible labels. No fake metrics in production UI. Simple Mode (chat and attachments) follows MVP, using supported structured provider interfaces rather than terminal scraping.

## Out of scope for MVP
Cloud accounts, billing, remote host, mobile apps, public marketplace, automated multi-agent orchestration, hosted inference, universal subscription quota monitoring, credential sharing, forced rewrite of an existing external CLI. No background persistence of sessions unless separately implemented and tested.

## Non-functional requirements
- UI remains responsive while agents run; bounded output buffer and backpressure; no UI-thread blocking.
- Local database migrations are transactional where supported; backup before destructive migration; test recovery.
- No secrets in logs or exports. Default session metadata only; raw terminal output ephemeral and bounded.
- Native UAT per advertised OS/architecture, including resize, cancellation, Unicode and crash recovery.
- Proposed performance targets on reference Linux/macOS machines: cold start <= 3 s excluding provider startup; idle app memory <= 150 MiB excluding provider processes (measure full app/WebView and report methodology); these are targets, not guarantees.

## Business model (hypotheses)
Community free, local-first; Pro $5/month for optional sync/remote features; Team $9/member/month for centralized configuration and analytics; Enterprise custom. Model costs separate. Validate pricing before billing build. Distribution via GitHub releases, docs, developer communities and direct pilots. License and trademark/domain remain undecided pending review; do not publish proprietary code or assets without rights.

## Success gates
Internal: daily use on Linux/macOS for one week, no critical process/credential bugs. Beta: target 20 testers, 5 team conversations, measure activation (first successful session), week-2 retention, crash-free sessions and support burden with consent. Commercial: paid pilot commitments and validated remote/cloud security before general availability.
