<p align="center"><img src="apps/desktop/src-tauri/icons/source/icon.svg" width="96" alt="Orkivo icon"></p>
<h1 align="center">Orkivo</h1>

<p align="center"><b>A local-first desktop workspace for developers working with CLI agents.</b><br>
Real terminals on your machine or SSH hosts, Claude Code and Codex started with the account and model you choose, and a live view of what every agent is doing.<br>
Linux, macOS and Windows. No cloud account, no credential collection.</p>

<p align="center"><b><a href="https://egin10.github.io/orkivo/">Documentation</a></b> · <b><a href="https://github.com/egin10/orkivo/releases">Download</a></b> · <b><a href="#quick-start">Quick start</a></b></p>

<p align="center">
<a href="https://github.com/egin10/orkivo/actions/workflows/ci.yml"><img src="https://github.com/egin10/orkivo/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
<img src="https://img.shields.io/github/v/release/egin10/orkivo?label=release" alt="Latest release">
<img src="https://img.shields.io/badge/Linux%20%C2%B7%20macOS%20%C2%B7%20Windows-Tauri%202-b9a0e8" alt="Linux, macOS and Windows with Tauri 2">
</p>

Orkivo is a **desktop app** built with Rust and Tauri. It runs **shells and agent CLIs** in real terminals, keeps **several provider accounts** side by side, and shows **usage limits**, **Git changes** and **agent activity** in one window. Everything stays on your computer.

<p align="center"><img src="docs/assets/screenshots/tour.gif" width="900" alt="Tour of Orkivo: first-run onboarding, Overview, Chats with a table, a chart and the account and model menu, Workspaces, then Settings with the MCP, Databases and Plugins tabs"></p>

<p align="center"><sub>The tour: first-run setup → Overview → Chats → Workspaces → Settings → MCP, Databases and Plugins.</sub></p>

## What you can do

| Use it for | What Orkivo gives you |
|---|---|
| **Terminals** | Tabs per space (this computer or an SSH host), nested splits, drag-to-resize panes and right-click actions. Shells re-attach after a reload. |
| **Agents** | Start Claude Code or Codex beside your shell. The sidebar groups agents by Working, Asking and Idle and notifies you when a turn finishes. |
| **Accounts** | Several Claude Code and Codex accounts, each signed in through the provider's own CLI. Models are listed by the provider. |
| **Files** | Files and Changes drawers that follow the selected pane's folder: VS Code style file and diff viewer, file-type icons, previews for HTML, images and PDFs, archive listings, and Open with default app for office, audio and video files. |
| **Usage** | Per-account limits on the Overview as progress bars with reset times. |
| **Extensions** | Installed Plugins and Skills grouped by provider and account. Update plugins, and share Skills and plugins as `.zip` packages that others import into the profiles they choose. |
| **Chats** | A simple chat window for everyday users: pick a Claude Code or Codex account and chat in tabs. The AI can read and edit files in the chat's folder, search the web and use connected tools such as Databases. |
| **MCP servers** | *Settings → MCP*: see which MCP servers each Claude Code and Codex account has, and install one into several accounts at once without typing `mcp add`. Pick the provider and accounts, enter a URL (with headers such as `Authorization`) or a local command, review the commands and install. Token values are never shown. |
| **Databases** | *Settings → Databases*: give agents read-only access to PostgreSQL, MySQL, MariaDB, SQL Server or SQLite through [DBHub](https://github.com/bytebase/dbhub) (MCP), in the accounts you pick. Agents explain each query and ask before slow ones; connections export and import without passwords. |

## Quick start

Install Claude Code or Codex if you want to run agents. Building from source also needs Rust (via rustup), Node 26 with npm and the [Tauri system packages](https://v2.tauri.app/start/prerequisites/) for your OS.

### 1. Get Orkivo

**Linux or macOS — run as your own user:**

```sh
curl -fsSL https://raw.githubusercontent.com/egin10/orkivo/main/install.sh | sh
```

**Windows — paste into a normal PowerShell window:**

```powershell
irm https://raw.githubusercontent.com/egin10/orkivo/main/install.ps1 | iex
```

The scripts download the latest release, verify its SHA-256 checksum and install without admin rights. Read them before running: [install.sh](install.sh) · [install.ps1](install.ps1).

> **Unsigned builds:** macOS and Windows installers are not code-signed yet. macOS: right-click the app and choose **Open**. Windows: **More info → Run anyway** in SmartScreen.

<details>
<summary><b>Other installation methods</b></summary>

- **Manual download:** get the `.AppImage`, `.deb`, `.dmg`, `.msi` or `.exe` from [Releases](https://github.com/egin10/orkivo/releases). On Debian or Ubuntu: `sudo apt install ./Orkivo_*_amd64.deb`.

- **From source (any OS):**

  ```sh
  git clone https://github.com/egin10/orkivo.git
  cd orkivo/apps/desktop && npm ci && npm run tauri dev
  ```

- **Build installers yourself:**

  ```sh
  cd apps/desktop && npm run tauri build
  # output: target/release/bundle/
  ```

- **Uninstall and data:** see the [install guide](docs/install.md).

</details>

### 2. Add a workspace

Open **Workspaces**, add a folder, then use the terminal button to open a shell there.

### 3. Start an agent

In **Spaces**, use **Start agent**, pick the provider, account and model, and work beside your shell. Add SSH hosts with **Add host** under Spaces.

[Read the user guide →](docs/guide.md)

## Platform support

| | Linux x64 | macOS ARM64 | Windows x64 |
|---|---|---|---|
| Terminals, agents, SSH spaces | ✓ | Build from source | Build from source |
| Installers from Releases | ✓ `.AppImage` `.deb` | `.dmg` (unsigned) | `.msi` `.exe` (unsigned) |
| In-app update | ✓ AppImage | Open releases | Open releases |
| Branch, Files and Changes follow `cd` | ✓ | Start folder only | Start folder only |
| Codex usage refresh | ✓ | | |
| Native UAT | ✓ | Pending | Pending |

## Documentation

| Guide | Contents |
|---|---|
| [Install](docs/install.md) | Installers, unsigned build warnings, updates, uninstall and data locations |
| [User guide](docs/guide.md) | Overview, Workspaces, Databases, Spaces and Files, Search, Agents, Settings, sharing and account usage |
| [Development](docs/development.md) | Repository layout, prerequisites, checks and the release process |
| [Architecture](docs/ARCHITECTURE.md) | Core, IPC, session supervisor, storage and security boundaries |
| [Product overview](docs/PRD.md) · [Roadmap](docs/ROADMAP.md) | Vision, principles and scope; what is done, next and later |
| [Decision records](docs/adr/README.md) | ADRs for stack, providers, sessions, updates, SSH spaces and databases |

## Security & privacy

- Provider sign-in happens in each provider's own CLI. Orkivo stores no provider credentials.
- SSH hosts are saved as name, destination and port only. Your `ssh` handles keys, passwords and host verification.
- Chats run the provider CLI with the account you choose; messages and files the AI reads go to that provider, as with the CLI on its own.
- No telemetry. The update check reads public release metadata only.
- Database connection strings stay in a private file on your computer (owner-only on Linux and macOS) and are never shown again or put on a command line.
- Share packages hold Skills and plugin names only: no logins, keys or local paths. Imported plugins install only after you approve that they may run code.
- HTML previews run in an isolated sandbox that cannot reach Orkivo; only files inside the workspace folder are served.
- Selecting a workspace folder is not a sandbox: shells and agents run with your user's permissions.

Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

## Development

```sh
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
cd apps/desktop && npm run typecheck && npm run lint && npm test && npm run build
```

See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. Notices for bundled dependencies are in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).

## Star History

<a href="https://www.star-history.com/#egin10/orkivo&Date">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=egin10/orkivo&type=Date&theme=dark" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=egin10/orkivo&type=Date" />
   <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=egin10/orkivo&type=Date" />
 </picture>
</a>

## License

[MIT](LICENSE)
