# Phase 05 Plan: Agent Profiles, MCP, Skills and Usage

For current product scope and acceptance gates, see the [roadmap](ROADMAP.md) and [ADR 0013](adr/0013-open-source-provider-profiles.md).

Status: Closed (pilot waived, 2026-12-06); approved with all recommendations · Date: 2026-12-06 · Base: `82c4a7e`

## Exit gate (ROADMAP)
Add capabilities backed by pilot needs. Evaluate multiple connections per provider, starting with Codex, and validate an additional structured adapter before promising broader Simple Mode coverage.

PRD (Public Beta): expanded profiles, MCP, skills and usage are prioritized by pilot needs. Available usage identifies its source and coverage, and estimates stay distinct from provider invoices.

## The main problem
The gate says "backed by pilot needs", but the Phase 04 pilot was waived. **No pilot evidence exists**, so MCP, skills and custom profiles would be speculative work (AGENTS.md: no speculative features). This plan therefore:
- builds only what needs no pilot evidence and is already half-done (usage);
- gets pilot evidence first (the pre-pilot checklist from Phase 04);
- turns the two "evaluate / validate" items into short written evaluations and spikes, not product features.

## What already exists
- Each assistant reply stores `input_tokens` and `output_tokens` from the API's `usage` (migration 0003). The UI does not show them yet.
- Three built-in profiles (Phase 04), not editable.
- One structured adapter (Anthropic Messages API). Codex runs only in the terminal; its app-server was evaluated in Phase 03 §6 and rejected for now (F1).
- One connection per provider.

## Proposed work
| ID | Task | Owner | Acceptance |
|---|---|---|---|
| P5-01 | **Pre-pilot checklist (from Phase 04).** A real key check and one real turn, save through the native dialog once, and one moderated session with a researcher. A short script asks which missing capability blocked them (profiles, MCP, skills, usage, other). | QA + human | Notes in the report; each Phase 05 feature below is marked "pilot asked" or "not asked" |
| P5-02 | **Usage view.** Show tokens per reply and per conversation, from the stored values. Label the source ("reported by the Anthropic API for this reply") and the coverage (only replies sent through Orkivo; missing values shown as "not reported"). No cost in money unless decision 3 says so; if shown, it is labelled an estimate, not an invoice. | Frontend (+ Backend for one totals query) | Totals match the stored rows; tests for missing values and the labels |
| P5-03 | **Usage in Markdown export.** Optional: add token counts to the saved conversation. | Backend | Only if decision 4 says yes |
| P5-04 | **Multiple connections per provider: evaluation (Codex first).** Written evaluation, no code: how Codex separates accounts (`CODEX_HOME` or equivalent, from official docs), how Orkivo would keep per-connection environment without reading credentials, data-model change (`connection_profiles` already exists), and the risks. | Backend | ADR 0008 draft with a recommendation |
| P5-05 | **Additional structured adapter: spike.** Revisit Codex app-server with Orkivo owning its lifetime: start a dedicated instance in its own process group, stop it, verify no process is left (this is the F1 fix path). Uses the CLI's native login; **no paid turn is run** (only start, handshake if free, and cleanup). If cleanup cannot be guaranteed, the result is "not validated" and Simple Mode stays Anthropic-only. | Backend + QA | Spike report: PASS/FAIL on cleanup; F1 closed or kept open with evidence |
| P5-06 | **MCP, skills, custom profiles.** Not built in Phase 05 unless P5-01 shows a pilot need. If one is asked for, write a separate mini-plan for approval first. | — | Decision recorded |
| P5-07 | **QA.** Local gates, native UAT of the usage view on Linux, CI with approval. | QA | Report with PASS / FAIL / NOT RUN / BLOCKED |

Order: P5-01 (can run in parallel with P5-02) → P5-04, P5-05 → P5-06 decision → P5-07.

## Decisions needed
1. **Pilot first or build first?** Recommendation: run P5-01 as soon as you have a key and a researcher; build P5-02, P5-04 and P5-05 meanwhile because they do not depend on it. Alternative: waive the pilot again and close Phase 05 with usage and the evaluations only.
2. **MCP / skills / custom profiles.** Recommendation: do not build without pilot evidence (P5-06). Alternative: build one now (name which).
3. **Money estimate in the usage view.** Recommendation: tokens only. Prices change and would need a price table that goes stale; the PRD requires estimates to stay distinct from invoices. Alternative: show an estimate from a price table in code, labelled "estimate".
4. **Usage in Markdown export.** Recommendation: no (keeps the saved file about the content). Alternative: yes, as a footer.
5. **P5-05 spike scope.** Recommendation: process lifetime and cleanup only, with no paid turn. Running a real Codex turn would use your subscription quota and needs separate approval.

## Constraints
- No new dependencies expected. If the spike needs one, an ADR comes first.
- No paid inference in tests or CI. No reading of Codex or Anthropic credentials; Codex uses its own login.
- Migrations stay additive. P5-02 probably needs none.
- Local gates as before, then one push and `workflow_dispatch` with approval.

## Risks
- Without P5-01, the "pilot needs" part of the gate cannot be met (as in Phase 04).
- P5-05 may fail; then the "additional structured adapter" part of the gate is NOT met, and Simple Mode stays Anthropic-only.
- Open findings carry over: F1 (targeted by P5-05), F5 (bundle > 500 kB), F6 (unexplained close).
- macOS UAT is still NOT RUN.
