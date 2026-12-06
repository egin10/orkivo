---
title: User guide
---

[Home](index.md) · [Install](install.md) · [User guide](guide.md) · [Development](development.md)

# User guide

- **Overview**: workspaces, running agents and usage per account. Clicking a workspace opens a terminal in its folder.
- **Workspaces**: add, rename and remove workspaces. Each row opens a terminal or starts a new agent there. Removing a workspace never deletes its files.
- **Spaces**: terminal tabs. **Local** is this computer; SSH hosts added with **Add host** appear below it (see [ADR 0018](adr/0018-ssh-spaces.md)). A new tab opens a plain shell; **Start agent** runs Claude Code or Codex beside it. Right-click a pane, or use the toolbar, to split or close it; drag the divider to resize. The branch label, **Files** and **Changes** follow the selected pane's folder (Linux). **History** at the right of the tab bar lists past agent sessions. Remote tabs are shell-only: run the agent CLI yourself on the host.
- **Search** (top left, `Ctrl+K`): jump to pages, settings tabs, running agents, workspaces and hosts.
- **Agents** (bottom left): running agents grouped by Working, Asking and Idle.
- **Settings**: tabs for Accounts, Plugins, Skills and General.

Accounts are named profiles per provider, signed in through the provider CLI. A session uses the account and model chosen at launch; model lists come from the provider. Plugins and Skills are grouped by provider and account. See the [acceptance gates](ROADMAP.md#core-accounts-and-installed-extensions) for required validation.

Provider CLIs and third-party extensions have their own licenses and terms. Third-party notices for bundled dependencies are in [THIRD_PARTY_LICENSES.md](https://github.com/egin10/orkivo/blob/main/THIRD_PARTY_LICENSES.md); see [SECURITY.md](https://github.com/egin10/orkivo/blob/main/SECURITY.md) to report a vulnerability and [CONTRIBUTING.md](https://github.com/egin10/orkivo/blob/main/CONTRIBUTING.md) to contribute.

## Account usage

Overview shows usage per account as progress bars with percentage and reset time. Provider setup and the optional Anthropic API key are under **Settings → Accounts**.

On Linux, **Refresh** asks the confirmed Codex CLI for the selected account's usage and limits through its documented App Server interface. It uses that account's `CODEX_HOME` and starts no model turn. On Unix, Orkivo automatically records available limits for named Claude Code accounts when a supported subscription reports them after a response. This uses the Orkivo status line for that session. The native `/usage` command is also available. The most recent reading is stored per account across restarts. The UI labels expired readings and failed refreshes **Stale**. The Anthropic API row summarizes tokens recorded in local Orkivo conversation history.
