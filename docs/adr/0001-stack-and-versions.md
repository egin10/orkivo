# ADR 0001: Stack and pinned versions

Status: Accepted for Phase 00 (pending human review) · Date: 2026-12-05

## Context
TECH_STACK.md requires verified, pinned versions. On 2026-12-05 the registries offered Tauri 3.0.0-alpha.6 as "latest", and Tauri 2.13.0 as the newest stable 2.x.

## Decision
- Rust 1.100.1 pinned via `rust-toolchain.toml`. Tauri requires rust-version 1.92, which is declared as the workspace MSRV.
- Tauri `2` (resolved 2.13.0), tauri-build 2.8.0, @tauri-apps/api and cli 2.13.0. Tauri 3 alpha rejected: not stable.
- React 19.3.1, Vite 8.4.1, TypeScript 5.9.3. TS 7 was rejected because typescript-eslint did not yet target it. Exact npm versions are pinned in package.json and package-lock.json.
- Tailwind 4.3.5 (Vite plugin, no config file), shadcn CLI 4.24.1 ("base-nova" style on @base-ui/react, `cn` helper package from shadcn-ui).
- Node 26 (local and CI).
- Zustand, Tokio (beyond Tauri's runtime), tracing, reqwest, keyring: **not added**. Nothing needs them yet.

## Consequences
Cargo.lock and package-lock.json are the source of truth. Upgrades are explicit, not incidental.
