# ADR 0013 — MIT licensing, provider profiles, and installed extensions

Status: Product direction accepted by the owner (2026-12-06). Implementation and native validation pending.

## Context

Orkivo is a local-first desktop workspace with Sessions as its primary workflow. ADRs 0010–0012 introduced Claude profile selection and an external CLI integration. The owner chose MIT for Orkivo and requested installed Skills and Plugins grouped by account.

## Decision

- License Orkivo source and documentation under MIT. Third-party material retains its own terms. an external CLI remains an optional integration with a separately installed executable.
- Keep a local connection profile registry in the shared core. Account labels and default selection are local metadata. Provider-native sign-in stores credentials. Each session binds to a resolved profile and model at launch. Removing a profile unregisters it while preserving provider files.
- Validate Claude Code with isolated `CLAUDE_CONFIG_DIR` directories first, then Codex CLI over PTY with isolated `CODEX_HOME` directories and a validated credential store. Evaluate additional providers using the same acceptance criteria. Treat simultaneous sessions and the ability to switch a CLI's global active account as separate capabilities.
- Skills and Plugins each group observed installations by provider and named profile, including the provider default. Show known source, version, scope and enabled state. A shared install can appear under affected profiles with its shared scope identified. An unverified or unavailable group carries its status even if cached observations exist. Import and catalog membership alone provide no installation evidence.
- Use provider-specific inventory and apply operations. Before applying, show the target profiles and planned changes. Require explicit approval for hooks, including unknown hook status. Show per-profile results and refresh the inventory after apply.
- Reference external CLI profiles explicitly when supported. Identify which manager owns an installation before proposing a change. Keep one manager per installation and surface ambiguous ownership.

## Alternatives considered

A external-CLI-only registry would tie general profile support to Claude Code and that CLI. A single merged Installed list would hide which account actually sees an item. Provider and account grouping gives users the context needed to verify installation and target changes.

## Consequences

This supersedes the external-CLI-only product direction and separate-library inventory model in ADRs 0011–0012. ADR 0010 remains the basis for session-first navigation and Claude profile selection. ADR 0008 provides historical Codex spike evidence. Each provider must separately demonstrate account isolation and accurate inventory before Orkivo advertises those capabilities. See the [roadmap acceptance gates](../ROADMAP.md#core-accounts-and-installed-extensions).
