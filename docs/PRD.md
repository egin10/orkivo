# Orkivo — Product overview

## Vision
Orkivo is a local-first desktop workspace for developers who run CLI agents such as Claude Code and Codex across their projects: real terminals, several accounts side by side, and the files, changes and tools those agents work with, in one place.

## Who it is for
Developers and small teams who use more than one CLI agent or account, work across several repositories and machines, and want to see what their agents are doing without giving up their own terminal.

## Principles
- **Local-first.** No Orkivo account or cloud service is needed. Online providers still need the internet and their own sign-in.
- **Provider-neutral.** Features depend on detected provider capabilities; Orkivo does not promise parity between providers.
- **Private by default.** No telemetry. Orkivo never uploads credentials, prompts, source code or terminal output, and never collects provider credentials: sign-in happens in each provider's own CLI.
- **User in control.** Installs, updates, plugin changes and anything that may run code need explicit approval. Running processes are visible and can be stopped.
- **Honest about safety.** A workspace folder is not a sandbox; shells and agents run with the user's permissions.

## Scope today
- **Spaces:** terminal tabs on this computer or on SSH hosts, with splits, agents beside the shell, and Files and Changes drawers that follow the selected pane.
- **Accounts:** several local profiles per provider, each isolated in its own provider config folder.
- **Plugins and Skills:** installed items grouped by provider and account; changes target chosen accounts after review; share packages to exchange Skills and plugins.
- **Databases:** read-only database access for agents through DBHub (MCP).
- **Overview:** workspaces, running agents and per-account usage.

## Not in scope
Hosted inference, credential sharing, universal quota monitoring, mobile apps and a marketplace. Remote Host, optional Cloud sync, workflows and a curated Hub are ideas for later, built only if there is demand (see the [roadmap](ROADMAP.md)).

## Quality targets
- The UI stays responsive while agents run; terminal output is bounded and never blocks the UI thread.
- Database migrations are transactional; secrets never appear in logs or exports.
- Each advertised platform passes native testing, including resize, cancellation, Unicode and crash recovery.
- Targets on reference Linux machines: cold start within 3 s (excluding provider startup) and at most 350 MiB idle memory (PSS of the app and its WebView processes). These are targets, not guarantees.
