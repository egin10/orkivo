---
title: Development
---

[Home](index.md) · [Install](install.md) · [User guide](guide.md) · [Development](development.md)

# Development

## Layout

```
Cargo.toml                 Cargo workspace (resolver 3)
rust-toolchain.toml        Rust 1.100.1 pin
crates/orkivo-core/        Core library, no Tauri: storage (SQLx/SQLite), provider detection, PTY
apps/desktop/              React + Vite + TS + Tailwind/shadcn frontend
apps/desktop/src-tauri/    Tauri 2 shell: typed IPC commands over orkivo-core
.github/workflows/ci.yml   Linux/macOS/Windows checks
```

## Prerequisites

Verified on CachyOS x86_64.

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

## Third-party licenses

`THIRD_PARTY_LICENSES.md` lists the dependencies shipped in the app and is bundled with installers. Regenerate it after changing dependencies:

```sh
python3 scripts/third_party_licenses.py
```

See [CONTRIBUTING.md](https://github.com/egin10/orkivo/blob/main/CONTRIBUTING.md) before opening a pull request and [SECURITY.md](https://github.com/egin10/orkivo/blob/main/SECURITY.md) to report a vulnerability.

## Releasing

Releases need the maintainer's approval at every outward step.

1. Add notes under `## [Unreleased]` in `CHANGELOG.md`.
2. Run `python3 scripts/bump_version.py X.Y.Z`. It sets the version in `package.json`, `package-lock.json`, `tauri.conf.json`, both `Cargo.toml` files and `Cargo.lock`, and dates the changelog section. Review the diff and commit it as `Release vX.Y.Z`.
3. Push `main` and the tag `vX.Y.Z`. The **Release** workflow checks that the tag matches the app version, builds installers for Linux (`.deb`, `.AppImage`), macOS (`.dmg`) and Windows (`.msi`, `.exe`), and uploads them with `SHA256SUMS` to a **draft** GitHub Release.
4. Test the draft installers natively, including `install.sh` and `install.ps1` once the release is public, then publish the release on GitHub. The install scripts pick assets by name (`*_amd64.AppImage`, `*_aarch64.dmg`, `*_x64-setup.exe`) and require `SHA256SUMS`; keep those names if the release workflow changes.

One-time setup:

- Create a `release` environment (Settings → Environments) with yourself as required reviewer.
- For in-place AppImage updates, generate an updater key pair with `npm run tauri signer generate`. Store the private key and its password as the `release` environment secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, and the public key as the repository variable `TAURI_UPDATER_PUBKEY`. The workflow then signs the AppImage and publishes `latest.json`. Without them, releases still build but the app offers **Open releases** instead of **Update now**.
- macOS and Windows installers are not code-signed yet, so users see Gatekeeper or SmartScreen warnings (see [Install](install.md)).
