# Orkivo — Technology Stack & Dependency Policy

Status: Current baseline. Pinned versions live in `rust-toolchain.toml`, `Cargo.lock` and `package-lock.json`.

| Layer | Selection | Notes |
|---|---|---|
| Core | Rust stable | Pin toolchain after testing; Cargo workspace |
| Desktop | Tauri 2 | System WebView, typed IPC, platform capabilities |
| UI | React + Vite + TypeScript | Strict TS, npm lockfile |
| Styling | Tailwind CSS + shadcn/ui | Accessible Base UI primitives and shared theme tokens. Component styling follows the [Neobrutalism Components](https://github.com/ekmas/neobrutalism-components) reference |
| State | Zustand | Add only if needed; avoid duplicate server state |
| Async | Tokio | Bounded channels, cancellation, blocking work isolated |
| Terminal | portable-pty + xterm.js | Verify PTY and ConPTY support on target OS |
| Chat charts | Chart.js 4.6.3 (MIT), loaded on demand | Renders plain JSON ```chart blocks only (ADR 0020) |
| Storage | SQLite + SQLx | Migrations, WAL only after testing, local data directory |
| Credentials | OS credential store | Evaluate keyring crate and Linux Secret Service availability |
| Serialization | Serde | Explicit DTOs, no secret serialization |
| Logging | tracing | Local redacted diagnostics |
| HTTP | reqwest | Only when necessary; verify TLS backend |
| Tests | cargo test, Vitest, Playwright | Browser tests mock IPC; native smoke tests separate |
| CI | GitHub Actions | Linux/macOS/Windows matrix; pin actions; no paid AI calls |
| Future cloud | Go, PostgreSQL, optional Redis, Nginx | Separate service only after validation |

## Licensing and provider integrations

Orkivo uses SPDX `MIT` in first-party package metadata and ships the [MIT License](../LICENSE). Preserve third-party notices and verify redistribution rights for dependencies, assets and any bundled tools. Provider CLIs are external executables governed by their own terms. The core stores nonsecret profile metadata locally and uses provider-native credential storage and inventory mechanisms.

## Dependency rules
Use maintained packages with compatible licenses; pin exact resolved dependencies via lockfiles. Verify official docs, package source and license before introducing a dependency. Avoid unneeded frameworks, network services and unsafe Rust. Any unsafe code needs documented invariant and review. Do not upgrade major versions incidentally. Record ADR for significant architecture changes. Run cargo fmt, clippy, test; npm typecheck, lint, test, build. Evaluate cargo audit and npm audit findings, do not auto-fix breaking upgrades. Generate SBOM and sign releases before public distribution where feasible.

## Development environment
CachyOS Linux x64 primary; Mac mini M2 native macOS ARM64 secondary; Windows x64 requires native validation before it is advertised. macOS Intel release requires separate native validation. Use official prerequisite instructions for WebKitGTK/system packages, Xcode tools, MSVC/WebView2. Pin supported Node LTS and Rust after successful smoke build; document exact commands in README. Do not assume cross-build equals native test.

## Official verification references
- https://v2.tauri.app/start/prerequisites/
- https://v2.tauri.app/security/capabilities/
- https://v2.tauri.app/develop/sidecar/
- https://doc.rust-lang.org/cargo/reference/workspaces.html
- https://docs.rs/portable-pty/
- https://www.chartjs.org/docs/latest/
- https://xtermjs.org/
- https://docs.rs/sqlx/
- https://code.claude.com/docs/
- https://developers.openai.com/codex/

These are starting references; check current provider/platform contracts before implementation. Do not use private quota endpoints, browser session scraping or credential extraction. Provider subscriptions and API billing are separate; support only documented integration methods and applicable terms.
