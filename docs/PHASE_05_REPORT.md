# Orkivo — Phase 05 Report: Agent Profiles, MCP, Skills and Usage

Date: 2026-12-06 · Base: `82c4a7e` · Environment: CachyOS Linux 7.3.6 x86_64 · Rust 1.100.1 · Node 26.14.0 · codex-cli 0.174.0
Workflow: Backend → Frontend → QA, performed sequentially by one agent. Plan: docs/PHASE_05_PLAN.md (all recommendations approved).

**Status: CLOSED (human decision, 2026-12-06)**, with the pilot (P5-01) waived. The second structured adapter is not validated; Simple Mode stays Anthropic-only.

## 1. Summary
| ID | Result |
|---|---|
| P5-01 Pre-pilot checklist | **NOT RUN.** Needs a real key, a researcher and a desktop where the save dialog can be used |
| P5-02 Usage view | **Done.** See below |
| P5-03 Usage in the Markdown export | Not done (decision 4: no) |
| P5-04 Multiple connections (Codex) | **Evaluated** in ADR 0008: one Orkivo-owned `CODEX_HOME` per connection, with file-based login through `codex login`. Not built |
| P5-05 App-server spike | **Not validated.** Graceful stop cleans up; a crash leaves the MCP server running (F1, reproduced). Simple Mode stays Anthropic-only |
| P5-06 MCP / skills / custom profiles | Not built, because there is no pilot evidence (decision 2) |

P5-02 details:
- Each reply shows the tokens the Anthropic API reported, or "Tokens: not reported".
- The conversation header shows the totals, names the source, says how many replies were not reported, and ends with "Not a bill."
- There is no money estimate (decision 3). The totals are computed from data the app already loads, so no backend query or migration was needed (the plan had allowed for one).

## 2. Files
- **Modified:** `apps/desktop/src/Chat.tsx` (`replyUsage`, `usageSummary` and their display), `apps/desktop/src/Chat.test.tsx`.
- **Added:** `docs/PHASE_05_PLAN.md`, `docs/PHASE_05_REPORT.md`, `docs/adr/0008-codex-connections-and-app-server.md`.
- **No new dependencies, no migration.**

## 3. Checks (local)
| Check | Result |
|---|---|
| `cargo fmt --all --check`, `cargo clippy … -D warnings` | PASS |
| `cargo test --workspace` | PASS (36 core + 2 desktop) |
| `npm run typecheck`, `npm run lint` | PASS |
| `npx vitest run` | PASS (28; new: usage text, gaps, streaming excluded) |
| `npm run build` | PASS (existing warning: JS chunk > 500 kB) |
| `git diff --check` | PASS |
| Native UAT of the usage view | NOT RUN |
| CI (GitHub Actions) run 47621739391 on `9d30303`, `platforms: all` | PASS (ubuntu-24.04, macos-15, windows-2025) |

No paid provider call was made. The spike used an empty scratch `CODEX_HOME` with no login, so no credentials were read and no turn was run.

## 4. Spike notes (P5-05)
- The full evidence is in ADR 0008.
- Even without a login, `app-server` cloned `github.com/openai/plugins` and tried to reach the OpenAI WebSocket. A future adapter must disclose these calls or turn them off.
- All spike processes were cleaned up afterwards. The user's own Codex daemon and session were not touched.

## 5. Findings
| ID | Severity | Finding | Status |
|---|---|---|---|
| F1 | Medium | Codex app-server outlives Stop. The spike shows that MCP children use their own process group, so a crash orphans them | Open; fix path: kill by session id (ADR 0008) |
| F5 | Low | JS bundle > 500 kB | Carried over |
| F6 | Low | Unexplained app close (Phase 04) | Open |
| F8 | Low | Codex app-server makes network calls (plugin clone, WebSocket) without a login | New; only matters if an adapter is built |

No critical or high findings.

## 6. Gate
| Criterion | Status |
|---|---|
| Capabilities backed by pilot needs | **NOT MET**: pilot NOT RUN. Only usage was built, and it needed no pilot |
| Evaluate multiple connections per provider (Codex) | PASS (ADR 0008) |
| Validate an additional structured adapter | **FAIL / not validated** (crash cleanup) |

**Decision (human, 2026-12-06):** the pilot is waived and Phase 05 is closed. Carried forward:
- The Phase 04 pre-pilot checklist still applies before pilots: a real key check and one real turn, one moderated researcher session, and one save through the native dialog.
- No adapter beyond Anthropic is offered in Simple Mode until the session-wide cleanup (ADR 0008) is built and P5-05 passes.
- CI run 47621739391 on `9d30303`: PASS on all three platforms.

**Next:** Phase 06 needs separate approval.
