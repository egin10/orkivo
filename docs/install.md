---
title: Install
---

[Home](index.md) · [Install](install.md) · [User guide](guide.md) · [Development](development.md)

# Install

## Install script (recommended)

The scripts download the latest release, verify it against the release's `SHA256SUMS` and install for your user only (no `sudo` or administrator rights).

**Linux x64 or macOS (Apple silicon), in a terminal:**

```sh
curl -fsSL https://raw.githubusercontent.com/egin10/orkivo/main/install.sh | sh
```

**Windows x64, in a normal PowerShell window:**

```powershell
irm https://raw.githubusercontent.com/egin10/orkivo/main/install.ps1 | iex
```

Read the scripts before running them: [install.sh](https://github.com/egin10/orkivo/blob/main/install.sh) · [install.ps1](https://github.com/egin10/orkivo/blob/main/install.ps1).

| | Installs to | Notes |
|---|---|---|
| Linux | `~/.local/bin/orkivo` (AppImage) plus an app menu entry | Add `~/.local/bin` to `PATH` to run `orkivo` from a terminal |
| macOS | `~/Applications/Orkivo.app` | Not signed by Apple yet: open it once with right-click → **Open**. The script prints the optional `xattr` command but never runs it for you |
| Windows | Per-user install from the `.exe` installer, listed in the Start menu | Not code-signed yet: SmartScreen may ask you to choose **More info → Run anyway** |

The easiest way to remove Orkivo is **Settings → General → Uninstall Orkivo…**:
- **Copies from the install scripts:** Orkivo deletes its own files (the AppImage with its menu entry and icon, or `Orkivo.app`).
- **Windows installer:** Orkivo runs the Windows uninstaller.
- **System packages:** for `.deb` or MSI installs, Orkivo shows the command or the Windows Settings steps instead.

Tick **Also delete Orkivo's data** to remove workspaces, chats, database connections and settings as well. Provider logins and your own folders are never removed.

Or remove it with the scripts (your data is kept):

```sh
curl -fsSL https://raw.githubusercontent.com/egin10/orkivo/main/install.sh | sh -s -- --uninstall
```

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/egin10/orkivo/main/install.ps1))) -Uninstall
```

The scripts need a published release. Intel Macs and Windows on ARM have no release build yet; build from source instead.

## Linux x64 (Beta), manual install

Installers are unsigned. Get them from the **CI** workflow run manually on GitHub (artifact `orkivo-linux-x64`), or build them yourself (see [Development](development.md)) with `npm run tauri build -- --bundles deb,appimage`; output lands in `target/release/bundle/`.

SSH spaces need `ssh` on `PATH`; Orkivo stores only the host name, destination and port, never credentials.

- **AppImage** (any distribution): `chmod +x Orkivo_*.AppImage`, then run it. Uninstall: delete the file.
- **.deb** (Debian, Ubuntu): `sudo apt install ./Orkivo_*_amd64.deb`. Uninstall: `sudo apt remove orkivo`.

Uninstalling removes the program only. Your data stays until you remove it:
- Chats, workspaces and settings: `~/.local/share/dev.orkivo.desktop/`. Remove it with `rm -r ~/.local/share/dev.orkivo.desktop`, or first use **Settings → Delete all Orkivo data** inside the app.
- Folders you chose for chats are yours and are never removed by Orkivo.
- Anthropic and OpenAI keep data according to their own policies; deleting here does not affect it.

## macOS and Windows (build from source)

There are no installers yet. Build from source as described in [Development](development.md):

```sh
cd apps/desktop && npm ci && npm run tauri build
# output: target/release/bundle/  (macOS: .app/.dmg, Windows: .msi/.exe)
```

Builds are unsigned, so the system warns on first launch:

- **macOS**: right-click the app and choose **Open**, or run `xattr -dr com.apple.quarantine /Applications/Orkivo.app`.
- **Windows**: in SmartScreen choose **More info → Run anyway**.

Codex usage refresh and folder tracking for Branch, Files and Changes currently work on Linux only.

## Optional tools

Orkivo works without these; each one turns on a feature.

| Tool | Enables |
|---|---|
| Claude Code and/or Codex CLI | Agents, accounts, Plugins and Skills |
| Git | Branch label and the Changes drawer |
| Node.js 22.5+ (`npx`) | Databases (DBHub) |
| 7-Zip (`7zz`, `7z` or `7za` on PATH) | Listing 7z, rar, xz, iso and other archives (zip and tar.gz work without it) |

## Updates

The page header shows the running version. At startup, Orkivo checks GitHub and displays a dismissible toast in the bottom-right corner when a newer stable release is available. Use **Check for updates** or **Open releases** from that toast. The check requests public release metadata and sends no workspace or provider data.

**Update now** is available for Linux AppImages built with the Orkivo updater public key when the release provides an updater manifest. Stop any active sessions before applying, then close and reopen Orkivo. Debian and unsigned builds use **Open releases**.

For an authorized signed release, build the AppImage with a Tauri config overlay setting `bundle.createUpdaterArtifacts` to `true` and `plugins.updater.pubkey` to the approved public key. Provide the matching signing key to the release build using Tauri's signing environment. Publish the signed artifact and a `latest.json` manifest for the same version as the stable release tag after native update validation. See the [Tauri updater guide](https://v2.tauri.app/plugin/updater/).
