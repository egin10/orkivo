# Orkivo — Starter Documentation

Every AI. Every Agent. Everyone.

Status: Phase 00 foundation and feasibility spikes. This is not a usable product yet; see docs/PHASE_00_REPORT.md. Start with START_HERE.md. See [the roadmap](docs/ROADMAP.md) for the Developer Alpha, Universal Alpha, and Public Beta sequence. AGENTS.md and CLAUDE.md govern AI-assisted implementation. Architecture decisions are in docs/adr/.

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
