---
title: Orkivo
---

[Home](index.md) · [Install](install.md) · [User guide](guide.md) · [Development](development.md)

Orkivo is a local-first desktop workspace for developers who work with CLI agents such as Claude Code and Codex. It runs real terminals on your machine or on SSH hosts, starts agents with the account and model you pick, and shows what each agent is doing. It is open source under the MIT license.

> Orkivo is in Beta. Linux x64 is the tested platform; macOS and Windows build from source but are not yet validated.

![Tour of Orkivo](assets/screenshots/tour.gif)

## Highlights

- **Spaces**: terminal tabs on this computer or on SSH hosts, with splits, a VS Code style file and diff viewer, and the current Git branch of the active pane.
- **Agents**: start Claude Code or Codex next to your shell; the sidebar shows which agents are working, asking for input or idle.
- **Accounts**: several provider accounts side by side, each signed in through the provider's own CLI. Orkivo never collects credentials.
- **Usage**: per-account limits with progress bars and reset times on the Overview.
- **Files**: file and diff viewer, previews for HTML, images and PDFs, archive listings, and Open with default app for office, audio and video.
- **Plugins and Skills**: installed items grouped by provider and account, plugin updates, and `.zip` share packages.
- **Databases**: read-only database access for agents through DBHub (MCP).

## Next steps

- [Install Orkivo](install.md)
- [Learn the interface](guide.md)
- [Build from source and contribute](development.md)
- [Architecture](ARCHITECTURE.md) · [Roadmap](ROADMAP.md) · [Decision records](adr/README.md)
