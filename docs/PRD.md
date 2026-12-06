# Orkivo — Product Requirements Document

Status: Product direction agreed | 2026-12-06

## Vision
Orkivo is a local-first workspace for developers and engineering teams running CLI agents across software projects.

## Users and problem
Developer Alpha serves developers and small engineering teams using multiple CLI agents, including several Claude Code logins side by side. The product addresses fragmented configurations, scattered sessions, and difficulty returning to previous work.

## Product principles
- Local-first: no Orkivo account or cloud required for desktop releases; online providers still require internet and their own authentication.
- Provider-neutral: explicit capability detection; no promises of feature parity.
- Privacy by default: no outbound product telemetry by default; no credential, prompt, source code or terminal output uploads.
- User control: explicit install/update consent, visible process state, cancellation and review of permissions.
- General-purpose workspace: a workspace can exist without a folder. Folder association and Git are optional.

## Release scope

- **Spaces** hold terminal tabs on this computer (Local) or on user-added SSH hosts. Shells and agent sessions run in a real PTY. Users select a connection profile and model before launching an agent. A running session keeps its selected profile and model. Accounts use provider-native sign-in and are independent of workspaces and model selection.
- **Accounts** supports multiple local profiles per supported provider. Validate Claude Code first using separate `CLAUDE_CONFIG_DIR` directories, then Codex CLI using separate `CODEX_HOME` directories and a validated credential storage mode. Extend to other providers after proving their account isolation. Removing a profile unregisters it and preserves provider data.
- **Skills and Plugins** each show installed items grouped by provider, then by named account or connection profile, including the provider's default profile. Each group shows its own installed items and known version, source, scope and enabled state. Show distinct empty, unknown and unavailable states. Shared installations identify their scope. Catalog entries and import-only items appear separately from installed inventory.
- **Extension changes** target explicitly selected compatible profiles. Preview affected profiles and changes before apply, require explicit approval for plugin hooks, and show results per profile. Personal tools and provider-managed data remain under user control.
- **an external CLI** is an optional Claude Code integration for externally managed profiles and tools. Native profile selection and inventory for supported providers are part of Orkivo.
- **Public Beta** uses a single developer workspace with Overview, Workspaces, Spaces and Settings (Accounts, Plugins, Skills, General); usage is shown on Overview. Advertise only native-validated platforms and capabilities. Linux x64 and macOS ARM64 are the initial targets. See the roadmap for account and extension acceptance gates.

## Data and privacy

Attachments reference existing files by default. Copying into a workspace is optional. Show the destination and content to be sent before provider transmission and obtain explicit approval. If a file disappears or access is revoked, keep history readable and require the user to select a file again before sending. If content changes, show that it changed and require approval of the new version.

Persist conversation history and generated artifacts locally. Terminal transcript persistence and cloud sync are off by default. Export and deletion cover Orkivo-managed data and explain the scope of provider-managed retention. Credential handling stays local or with the provider's official flow; Orkivo Cloud never collects provider credentials.

## Beyond Public Beta

Remote Host, optional Cloud, orchestration, and a curated Hub are product hypotheses. Hosted inference, universal quota monitoring, and credential sharing are outside the current scope.

## Non-functional requirements
- UI remains responsive while agents run; bounded output buffer and backpressure; no UI-thread blocking.
- Local database migrations are transactional where supported; backup before destructive migration; test recovery.
- No secrets in logs or exports. Default session metadata only; raw terminal output ephemeral and bounded.
- Native UAT per advertised OS/architecture, including resize, cancellation, Unicode and crash recovery.
- Proposed performance targets on reference Linux/macOS machines: cold start <= 3 s excluding provider startup; these are targets, not guarantees.
- Idle memory target (revised 2026-12-06, human decision): **Linux x86_64 release build: <= 350 MiB total idle PSS**, summed over the app and its WebView processes (WebKitWebProcess, WebKitNetworkProcess), excluding provider processes; method in docs/PHASE_02_REPORT.md §6. macOS gets its own baseline and target, measured on the Mac mini M2 when available. History: the earlier target was <= 150 MiB; Phase 00 measured 308 MiB and Phase 02 310–313 MiB, which exceeded it, mostly because of shared WebKitGTK/Mesa libraries (~156 MiB).

## Business model (hypotheses)
Community Edition stays free and local-first. Personal Pro, Team, Enterprise, self-hosted offerings, and Hub revenue are hypotheses. AI provider costs are separate from Orkivo subscriptions. Validate willingness to pay before building billing. Distribution via GitHub releases, docs, developer communities and direct pilots. Orkivo source and documentation are open source under the [MIT License](../LICENSE). Third-party code, tools, assets and extensions retain their own licenses. Trademark and domain decisions remain open.

## Success gates
Internal: daily use on Linux/macOS for one week, no critical process/credential bugs. Beta: target 20 testers, 5 team conversations, measure activation (first successful session), repeat session use, week-2 retention, crash-free sessions and support burden with consent. Commercial: paid pilot commitments and validated remote/cloud security before general availability.
