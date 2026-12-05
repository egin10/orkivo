# ADR 0003: Provider detection without auth capture

Status: Accepted for Phase 00 (pending human review) · Date: 2026-12-05

## Decision
Detection = resolve `claude` / `codex` on PATH with the `which` crate (handles PATHEXT and the executable bit), then run `<exe> --version` with an argument array, null stdin, a 5 s timeout (kill on expiry) and 4 KiB read cap. Only the first line is kept, at most 200 chars. A binary that exists but whose version fails is reported as `found` with `version: null`, so unknown is not the same as missing.

Not done: reading provider config/credential files, `auth status` calls, network, inference. Reported provider versions (Claude Code 2.1.337, codex-cli 0.174.0 locally; corrected 2026-12-06, the earlier "2.54.4" was a misread WebKitGTK version) are display-only. No compatibility range is enforced yet.

## Consequences
Running `--version` executes the binary the user already has on PATH. Identity validation (signature/path policy) is a Phase 01 gate (executable trust).
