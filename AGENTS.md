# Orkivo — Engineering Agent Instructions

## Source of truth
Read docs/PRD.md (product overview), docs/ARCHITECTURE.md, docs/TECH_STACK.md, docs/ROADMAP.md and the relevant ADRs before changing code. If they conflict, report the conflict and propose an ADR; do not silently invent product requirements. Work only on the task the maintainer authorized. Inspect the repository and working tree first; preserve user changes.

## Workflow
Human is Product Owner and Lead Architect. Use three roles only by default: Backend (Rust, IPC, storage, adapters), Frontend (React, UX, terminal), QA (independent review and tests). If agent delegation is unavailable, perform these roles sequentially and say so. Share typed contracts before parallel implementation; avoid overlapping file ownership. QA reports findings before release. Security is a responsibility of all three roles, not an additional agent by default.

## Hard rules
- Orkivo is MIT-licensed. Preserve third-party notices and verify redistribution rights before importing or bundling external material.
- Use provider capability checks for account isolation and source installed Skills and Plugins from per-profile inventory. See ADR 0013.
- No commit, push, merge, tag, publish, deploy or release without explicit human approval.
- For authorized commits, keep commit messages focused on the change and omit automated AI attribution trailers, including `Co-Authored-By: Claude`.
- No destructive commands, credential access, paid AI calls, global tool installation, or remote service changes without explicit authorization.
- No private provider API scraping, auth bypass, credential collection or source/prompt upload. Use documented interfaces and native login.
- Local-first; no cloud, registration, billing, mobile or marketplace code unless the maintainer approves it.
- No speculative dependencies, empty crates, massive refactors or unrelated formatting. Keep code idiomatic, typed, small and testable.
- Validate IPC inputs, use argument arrays instead of shell strings, bound output and ensure cleanup. Preserve user files. Never pretend folder selection is sandboxing.
- Do not weaken tests or permissions to make a build pass. Do not introduce secrets into fixtures/logs. No fake production data.
- Check current official docs and compatibility before choosing versions. Lock dependencies and document decisions. Do not copy code from other projects without authorization and compatible licensing.

## Quality gates
Use actual commands documented in README. Expected checks include cargo fmt --check, cargo clippy --workspace --all-targets -- -D warnings, cargo test --workspace, and frontend typecheck/lint/test/build. Run native smoke tests where supported. Browser tests with mocked IPC do not replace native UAT. Avoid tests that consume provider quotas by default. Report missing dependencies and unavailable platforms as BLOCKED or NOT RUN.

## Completion report
State scope and decisions, files changed, test commands/results, OS/architecture, unresolved findings (critical/high/medium/low), acceptance criteria status, and next proposed task. Include git status without committing. Distinguish PASS, FAIL, NOT RUN, BLOCKED. Never claim success without evidence. Stop before the next phase and request human approval.
