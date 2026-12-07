# Changelog

All notable changes to Orkivo are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- Spaces: terminal tabs on this computer and on SSH hosts, listed in the sidebar, with splits, resizable panes and right-click actions.
- Spaces: an Explorer style path bar shows the active shell's folder; click a parent folder, pick a folder from the `›` menus, or type a path to change to it.
- Agents: start Claude Code or Codex beside a shell, in the active terminal's current folder by default or in the workspace folder; the sidebar groups agents by Working, Asking and Idle and notifies when a turn finishes.
- Files and Changes drawers with a searchable list, a resizable file list, file-type icons, in-app previews for HTML (with its folder's assets), images and PDFs, archive listings (zip and tar.gz built in; 7z, rar and others through 7-Zip), Open with default app / Show in folder for office, audio and video files, right-click copy, paste, delete and new file or folder, and a VS Code style file and diff viewer that follow the selected pane's folder.
- Provider accounts with models listed by the provider, per-account usage limits on the Overview, and installed Plugins and Skills per account.
- Share Skills and plugins as `.zip` packages (export, review, import into several profiles) and an Update button for installed plugins.
- Chats page for everyday users: chat in tabs with a chosen Claude Code or Codex account, see what the AI did as plain steps, and continue chats later; attach files by drag and drop and allow or deny each change Claude wants to make.
- Databases page in the sidebar: give agents read-only access (no DML or DDL) to one or more databases through DBHub (MCP) in chosen accounts. Agents are told to explain each query with its plan and estimated time and to ask before queries over 10 seconds. Connections export and import as `.json` without passwords.
- Sidebar search (`Ctrl+K`) for pages, settings, agents, workspaces and hosts.
- Documentation site, security policy, contribution guide and third-party license notices.

### Removed
- The Anthropic API key chat and its settings; Chats uses your provider accounts instead (ADR 0020). Its old conversations are removed from the database and a saved API key is removed from the system password store.

## [0.0.1] - 2026-12-05

### Added
- First developer preview: workspaces, provider detection and terminal sessions on Linux.
