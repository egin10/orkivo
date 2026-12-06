# Orkivo

Orkivo is a local-first desktop workspace for developers working with CLI agents, licensed under [MIT](LICENSE). The historical Linux x64 Beta candidate is documented in [Phase 06](docs/PHASE_06_REPORT.md). See [Start Here](START_HERE.md) and the [roadmap](docs/ROADMAP.md) for the current product direction.

## Using Orkivo

- **Overview**: workspaces, running agents and usage per account. Clicking a workspace opens a terminal in its folder.
- **Workspaces**: add, rename and remove workspaces. Each row opens a terminal or starts a new agent there. Removing a workspace never deletes its files.
- **Spaces**: terminal tabs. **Local** is this computer; SSH hosts added with **Add host** appear below it (see [ADR 0018](docs/adr/0018-ssh-spaces.md)). A new tab opens a plain shell; **Start agent** runs Claude Code or Codex beside it. Right-click a pane, or use the toolbar, to split or close it; drag the divider to resize. The branch label, **Files** and **Changes** follow the selected pane's folder (Linux). **History** at the right of the tab bar lists past agent sessions. Remote tabs are shell-only: run the agent CLI yourself on the host.
- **Search** (top left, `Ctrl+K`): jump to pages, settings tabs, running agents, workspaces and hosts.
- **Agents** (bottom left): running agents grouped by Working, Asking and Idle.
- **Settings**: tabs for Accounts, Plugins, Skills and General.

Accounts are named profiles per provider, signed in through the provider CLI. A session uses the account and model chosen at launch; model lists come from the provider. Plugins and Skills are grouped by provider and account. See the [acceptance gates](docs/ROADMAP.md#core-accounts-and-installed-extensions) for required validation.

Provider CLIs and third-party extensions have their own licenses and terms. Third-party notices for bundled dependencies are in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md); see [SECURITY.md](SECURITY.md) to report a vulnerability and [CONTRIBUTING.md](CONTRIBUTING.md) to contribute.

## Layout
```
Cargo.toml                 Cargo workspace (resolver 3)
rust-toolchain.toml        Rust 1.100.1 pin
crates/orkivo-core/        Core library, no Tauri: storage (SQLx/SQLite), provider detection, PTY
apps/desktop/              React + Vite + TS + Tailwind/shadcn frontend
apps/desktop/src-tauri/    Tauri 2 shell: typed IPC commands over orkivo-core
.github/workflows/ci.yml   Linux/macOS/Windows checks
```

## Prerequisites (verified on CachyOS x86_64)
- Rust via rustup. `rust-toolchain.toml` selects 1.100.1 automatically.
- Node 26 + npm 12.
- Linux system packages per https://v2.tauri.app/start/prerequisites/ (WebKitGTK 4.1, etc.). On Arch-based systems: `sudo pacman -S --needed webkit2gtk-4.1 base-devel curl wget file openssl appmenu-gtk-module libappindicator-gtk3 librsvg xdotool`. They were already present on the reference machine.
- macOS: Xcode Command Line Tools. Windows: MSVC Build Tools + WebView2. Neither has been verified yet.

## Commands
```sh
# frontend (from apps/desktop)
npm ci
npm run typecheck
npm run lint
npm test            # Vitest with mocked Tauri IPC
npm run build
npm run tauri dev   # native dev shell (needs a display)
npm run tauri build -- --no-bundle   # release binary at target/release/orkivo-desktop

# rust (from repo root)
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```
No test calls a paid AI provider or reads credentials. The IPC smoke test runs `claude --version` / `codex --version` if they are on PATH.

App data (SQLite DB) lives in the OS app-data dir for `dev.orkivo.desktop` (Linux: `~/.local/share/dev.orkivo.desktop/`).

## Account usage

Overview shows usage per account as progress bars with percentage and reset time. Provider setup and the optional Anthropic API key are under **Settings → Accounts**.

On Linux, **Refresh** asks the confirmed Codex CLI for the selected account's usage and limits through its documented App Server interface. It uses that account's `CODEX_HOME` and starts no model turn. On Unix, Orkivo automatically records available limits for named Claude Code accounts when a supported subscription reports them after a response. This uses the Orkivo status line for that session. The native `/usage` command is also available. The most recent reading is stored per account across restarts. The UI labels expired readings and failed refreshes **Stale**. The Anthropic API row summarizes tokens recorded in local Orkivo conversation history.

## Orkivo updates

The page header shows the running version. At startup, Orkivo checks GitHub and displays a dismissible toast in the bottom-right corner when a newer stable release is available. Use **Check for updates** or **Open releases** from that toast. The check requests public release metadata and sends no workspace or provider data.

**Update now** is available for Linux AppImages built with the Orkivo updater public key when the release provides an updater manifest. Stop any active sessions before applying, then close and reopen Orkivo. Debian and unsigned builds use **Open releases**.

For an authorized signed release, build the AppImage with a Tauri config overlay setting `bundle.createUpdaterArtifacts` to `true` and `plugins.updater.pubkey` to the approved public key. Provide the matching signing key to the release build using Tauri's signing environment. Publish the signed artifact and a `latest.json` manifest for the same version as the stable release tag after native update validation. See the [Tauri updater guide](https://v2.tauri.app/plugin/updater/).

## Install and uninstall (Linux x64, Beta)
Installers are unsigned and come from a manual CI run (artifact `orkivo-linux-x64`) or from `npm run tauri build -- --bundles deb,appimage` (output in `target/release/bundle/`). macOS and Windows are not supported in this Beta.

SSH spaces need `ssh` on `PATH`; Orkivo stores only the host name, destination and port, never credentials.

- **AppImage** (any distribution): `chmod +x Orkivo_*.AppImage`, then run it. Uninstall: delete the file.
- **.deb** (Debian, Ubuntu): `sudo apt install ./Orkivo_*_amd64.deb`. Uninstall: `sudo apt remove orkivo`.

Uninstalling removes the program only. Your data stays until you remove it:
- Conversations and settings: `~/.local/share/dev.orkivo.desktop/`. Remove it with `rm -r ~/.local/share/dev.orkivo.desktop`, or first use **Settings → Delete all Orkivo data** inside the app.
- The API key: in the system password store under `dev.orkivo.desktop`. "Delete all Orkivo data" removes it; otherwise use your keyring tool (for example Seahorse or KWalletManager).
- Documents you attached and Markdown files you saved are yours and are never removed by Orkivo.
- Anthropic keeps API data according to its own policy; deleting here does not affect it.
