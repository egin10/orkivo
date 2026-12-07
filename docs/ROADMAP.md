# Orkivo — Roadmap

Orkivo is in Beta. This roadmap shows direction, not dates; later items depend on demand and feedback. Suggestions are welcome in [issues](https://github.com/egin10/orkivo/issues).

## Done
- Terminals with tabs, nested splits and SSH spaces; agents started beside the shell, with Working / Asking / Idle status and notifications.
- Several Claude Code and Codex accounts, each isolated; per-account usage on the Overview.
- Installed Plugins and Skills per account: install, enable, disable, update and remove plugins; install Skills; share Skills and plugins as `.zip` packages.
- Files and Changes drawers: code and diff viewer, previews for HTML, images and PDFs, archive listings, Open with default app.
- Databases through DBHub, read-only by default.
- Signed in-app updates (Linux AppImage), install scripts, release workflow with checksums.

## Next
- **Platforms:** native testing and signed builds for macOS (Apple silicon) and Windows x64; Branch, Files and Changes following `cd` on those platforms.
- **Codex extensions:** list and change Codex plugins once its CLI output is verified.
- **Sharing:** on a name conflict, offer to keep a copy or replace the installed Skill; share plugin and MCP configurations; share connection profiles as templates without secrets.
- **Accounts:** a provider and platform capability matrix based on native evidence.

## Later (ideas, built only with demand)
- **Orkivo Host:** watch and control sessions on your own machines over a private network.
- **Orkivo Cloud:** optional sync and team administration.
- **Orkivo Flow:** bounded multi-step workflows with cancellation and human approval.
- **Orkivo Hub:** a curated catalog distributing the same share packages.

## How changes ship
Plan, implement, test (Rust and frontend checks in CI), review, test natively, then release. Results are recorded as PASS, FAIL, NOT RUN or BLOCKED; nothing is called done without evidence. Notable changes go in the [changelog](../CHANGELOG.md) and design decisions in [decision records](adr/README.md). See [Development](development.md) for the release steps.
