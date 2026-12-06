# Start Here

Read the [README](README.md) for build commands and supported platforms. Orkivo is open source under [MIT](LICENSE). For current product work, start with the [PRD](docs/PRD.md), [roadmap](docs/ROADMAP.md), and [provider profile ADR](docs/adr/0013-open-source-provider-profiles.md).

Add a workspace, open it in **Spaces**, and start an agent with a provider account (sign in through the native CLI if needed). **Settings** lists installed Skills and Plugins for each provider and account. See the README for a tour of the UI.

## Historical Phase 00 kickoff

## Setup
1. Create a new directory `orkivo` (separate from an existing external CLI).
2. Copy the contents of this bundle into that directory, preserving `docs/`.
3. Open terminal in the directory and run `claude` using your existing account. Use an external CLI launcher instead if desired.
4. Paste the prompt below. No provider credentials are needed in the documents.

## Phase 00 kickoff prompt

You are implementing Orkivo, a local-first Universal AI Agent Workspace. Act as my implementation coordinator. Read AGENTS.md, CLAUDE.md, docs/PRD.md, docs/ARCHITECTURE.md, docs/TECH_STACK.md and docs/ROADMAP.md completely before making changes.

Execute Phase 00 / Sprint 01 only. First inspect current repository, OS, available tools, git status, and existing files. Review requirements and verify current official Tauri/Rust/provider documentation for compatibility. Produce a concise implementation plan and identify decisions or blockers. Then implement the non-destructive Phase 00 work within approved scope using Backend, Frontend and QA roles; if delegation is not available, work sequentially. Do not install global dependencies or use sudo without my explicit approval. Do not start Phase 01.

Use Rust stable + Tauri 2 + React/Vite/TypeScript + Tailwind/shadcn, SQLite and a minimal Cargo workspace. Keep the core independent from Tauri. Build a minimal responsive desktop shell, typed IPC smoke test, SQLite migration/CRUD spike, Claude Code/Codex detection spike and real PTY feasibility spike with a harmless local command. Do not invoke paid AI inference for automated tests. Do not attempt account switching or subscription quota scraping. Prefer one core crate rather than speculative modules. Preserve existing files and use no cloud services. If scaffolding targets a nonempty directory, use a temporary scaffold and merge reviewed files rather than overwriting blindly.

Run available formatting, lint, typecheck, test and build gates. Document exact environment and commands in README, record relevant ADRs under docs/adr/, and create docs/PHASE_00_REPORT.md with ORK-001 through ORK-013 status, evidence, findings and outstanding native UAT. Mark unavailable Windows/macOS tests NOT RUN; do not infer success from cross-build. Stop at the Phase 00 gate for my review. Do not commit, push, merge, tag, deploy or release.

## Expected results
A minimal working app scaffold and a verified feasibility report, not a complete product. Review the report before authorizing Phase 01. Run native testing on CachyOS first, then Mac mini M2; arrange Windows native testing later. Provider calls, signing and public distribution are not authorized by this kickoff.
