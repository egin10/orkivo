# Orkivo

Orkivo is a local-first desktop workspace for developers working with CLI agents such as Claude Code and Codex: real terminals on your machine or SSH hosts, agents started with the account and model you choose, and a live view of what each agent is doing. Licensed under [MIT](LICENSE).

**Documentation: https://egin10.github.io/orkivo/**

- [Install](docs/install.md): Linux x64 Beta installers; macOS and Windows from source
- [User guide](docs/guide.md): Overview, Workspaces, Spaces, Search, Agents and Settings
- [Development](docs/development.md): layout, prerequisites, build and test commands
- [Architecture](docs/ARCHITECTURE.md), [roadmap](docs/ROADMAP.md) and [decision records](docs/adr/README.md)

## Quick start (from source)

```sh
cd apps/desktop
npm ci
npm run tauri dev
```

Prerequisites: Rust via rustup (the pinned toolchain installs automatically), Node 26 with npm, and the [Tauri system packages](https://v2.tauri.app/start/prerequisites/) for your OS.

## Privacy

Orkivo works locally. Provider sign-in happens in each provider's own CLI; Orkivo stores no provider credentials, and SSH hosts are saved as name, destination and port only. The optional Anthropic API key is kept in the system password store. App data lives in the OS app-data folder for `dev.orkivo.desktop` (Linux: `~/.local/share/dev.orkivo.desktop/`).

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md). Provider CLIs and third-party extensions have their own licenses and terms; notices for bundled dependencies are in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
