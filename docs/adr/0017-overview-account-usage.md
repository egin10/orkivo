# ADR 0017 — Account usage in Overview

Status: Implemented locally. Native validation with authenticated provider accounts is pending.

## Decision

Overview shows Office, workspaces and one summary row per named account. Usage presents source and coverage, reset times and available daily activity. Accounts owns provider setup and the optional Anthropic API credential.

Codex refresh is user initiated and Linux-only. The Codex model list for the model picker uses the same app-server connection (initialization and `model/list` only) on Linux and macOS, where the session cleanup lists members with `ps` and `getsid`. The confirmed executable runs in its own OS session with the selected account's `CODEX_HOME`. Orkivo uses only initialization and the documented account usage and rate-limit reads. It starts no thread or model turn. The request has a timeout and an output cap. Cleanup terminates the owned session, including children in separate process groups that remain in that session. The latest successful snapshot is stored locally per account. A failed refresh marks the snapshot stale and preserves its values and timestamp. Age and expired limit windows also mark the display stale. Removing an account removes its cached usage.

On Unix, sessions launched for a named Claude Code account always enable usage collection. Orkivo passes a session-only `--settings` status line to Claude Code. The helper reads bounded stdin and saves only the documented five-hour and seven-day limit fields when present. It does not write Claude settings or read login credentials. The session uses the Orkivo status line for this launch. Until a supported session reports its limits, the UI shows unavailable and points to `/usage`. The Anthropic API summary uses token counts already recorded in local Orkivo conversations. These records cover replies across the local history, which can include replies from before API key rotation.

## Consequences

No app-server connection is started when Overview opens. It is started only by Codex refresh or by the model picker asking for Codex models, which needs a supported CLI version and a compatible logged-in account. Broader Codex structured sessions remain outside this decision. See [ADR 0008](0008-codex-connections-and-app-server.md) and the [Codex App Server reference](https://learn.chatgpt.com/docs/app-server).
