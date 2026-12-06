# Contributing to Orkivo

Thanks for your interest. Orkivo is MIT-licensed; by contributing you agree your work is released under the same license.

## Before you start

- Open an issue to discuss larger changes before writing code.
- Read [AGENTS.md](AGENTS.md) for the engineering rules (input validation, argument arrays instead of shell strings, no secrets in fixtures or logs) and the [docs](docs/) for product and architecture decisions. Record significant decisions as an ADR in `docs/adr/`.

## Development

Build and test commands are in the [development guide](docs/development.md#commands). Before opening a pull request, run:

```sh
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
cd apps/desktop && npm run typecheck && npm run lint && npm test && npm run build
```

Tests must not call paid AI providers or read real credentials.

## Pull requests

- Keep each pull request focused, with tests for new behavior.
- Describe what changed and how you verified it (OS and architecture for native checks).
- Add a line under `## [Unreleased]` in `CHANGELOG.md` for user-visible changes.
- If you add a dependency, check that its license is compatible with MIT and regenerate `THIRD_PARTY_LICENSES.md` (`python3 scripts/third_party_licenses.py`).
