---
title: Install
---

[Home](index.md) · [Install](install.md) · [User guide](guide.md) · [Development](development.md)

# Install

## Linux x64 (Beta)

Installers are unsigned. Get them from the **CI** workflow run manually on GitHub (artifact `orkivo-linux-x64`), or build them yourself (see [Development](development.md)) with `npm run tauri build -- --bundles deb,appimage`; output lands in `target/release/bundle/`.

SSH spaces need `ssh` on `PATH`; Orkivo stores only the host name, destination and port, never credentials.

- **AppImage** (any distribution): `chmod +x Orkivo_*.AppImage`, then run it. Uninstall: delete the file.
- **.deb** (Debian, Ubuntu): `sudo apt install ./Orkivo_*_amd64.deb`. Uninstall: `sudo apt remove orkivo`.

Uninstalling removes the program only. Your data stays until you remove it:
- Conversations and settings: `~/.local/share/dev.orkivo.desktop/`. Remove it with `rm -r ~/.local/share/dev.orkivo.desktop`, or first use **Settings → Delete all Orkivo data** inside the app.
- The API key: in the system password store under `dev.orkivo.desktop`. "Delete all Orkivo data" removes it; otherwise use your keyring tool (for example Seahorse or KWalletManager).
- Documents you attached and Markdown files you saved are yours and are never removed by Orkivo.
- Anthropic keeps API data according to its own policy; deleting here does not affect it.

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

## Updates

The page header shows the running version. At startup, Orkivo checks GitHub and displays a dismissible toast in the bottom-right corner when a newer stable release is available. Use **Check for updates** or **Open releases** from that toast. The check requests public release metadata and sends no workspace or provider data.

**Update now** is available for Linux AppImages built with the Orkivo updater public key when the release provides an updater manifest. Stop any active sessions before applying, then close and reopen Orkivo. Debian and unsigned builds use **Open releases**.

For an authorized signed release, build the AppImage with a Tauri config overlay setting `bundle.createUpdaterArtifacts` to `true` and `plugins.updater.pubkey` to the approved public key. Provide the matching signing key to the release build using Tauri's signing environment. Publish the signed artifact and a `latest.json` manifest for the same version as the stable release tag after native update validation. See the [Tauri updater guide](https://v2.tauri.app/plugin/updater/).
