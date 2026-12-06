# Phase 04 Plan: Document Workspace and Simple Mode · Universal Alpha

For current product scope and acceptance gates, see the [roadmap](ROADMAP.md) and [ADR 0013](adr/0013-open-source-provider-profiles.md).

Status: Approved (all recommendations, 2026-12-06) · Date: 2026-12-06 · Base: `18f33b1`

## Exit gate (ROADMAP)
A researcher completes the document workflow without Git or terminal knowledge, saves Markdown, and restores history after restart. Validate repeat use and API key onboarding.

PRD journey (Universal Alpha):
1. Create a workspace without Git.
2. Select a provider and a built-in agent profile.
3. Attach one local text document and approve sending it.
4. Submit an instruction and receive a streamed response.
5. Save the result as Markdown.
6. Close and reopen Orkivo; the conversation is restored.

Out of scope (Phase 05+): MCP, skills, usage dashboards, multiple connections per provider, a second structured adapter, custom profiles, PDF/DOCX input.

## What already exists (Phase 03)
Steps 3, 4 and 6 work. Workspaces can exist without a folder. Not yet there:
- **Simple Mode:** the UI is developer-first (Overview, Terminal, provider detection).
- **Built-in agent profiles:** every conversation uses one fixed request with no system prompt.
- **Save as Markdown:** missing.
- **API key onboarding:** a card on Overview, with no guidance for a non-developer.
- **F3:** the PRD says a missing file must be selectable again. Today the conversation is blocked.

## Proposed work
| ID | Task | Owner | Acceptance |
|---|---|---|---|
| P4-01 | **Mode switch.** Simple / Advanced, stored in local settings; first run defaults to Simple. Simple shows only Documents (workspaces → conversations → chat) and Settings, and hides Terminal, provider detection and paths where possible. | Frontend | Simple Mode contains no terminal, Git or CLI wording; Advanced is unchanged |
| P4-02 | **Built-in agent profiles.** 3 read-only profiles in code: *Summarize*, *Extract key points*, *Answer questions about the document*. Each is a system prompt. The profile is chosen when the conversation is created and stored on it (migration 0004 adds `conversations.profile`, NULL = the Phase 03 behaviour). | Backend + Frontend | The request carries the profile's `system`; old conversations still work; a unit test covers the body |
| P4-03 | **Save as Markdown.** "Save as Markdown" on an assistant reply and on the whole conversation. Native save dialog (`rfd`, already a dependency), default name from the title, `.md`. Writes only the path the user chose; no overwrite without the OS dialog's confirmation; atomic write (temp file + rename). The saved path is recorded as a generated artifact. | Backend + Frontend | The file contains exactly the rendered text; IPC validates the path and the size; tests for the formatter and for the write |
| P4-04 | **API key onboarding.** A guided first-run step in Simple Mode: what a key is, where to get one (Console link opened in the system browser), the billing note, paste, "Check key". "Check key" makes one free call (`GET /v1/models`) so no inference is billed. | Frontend + Backend | Valid, invalid and offline states shown in plain language; the key never returns to the webview; tests use the fake server |
| P4-05 | **Re-select a missing file (F3).** A missing attachment offers "Select the file again". After a new preview and approval, the attachment row is updated with the new path and hash. | Backend + Frontend | A conversation whose file moved can continue; tests for the update and the hash check |
| P4-06 | **Plain-language errors.** Map `NO_API_KEY`, `ATTACHMENT_CHANGED`, `PROVIDER_ERROR` (401, 429, 529, offline), `BUSY` and refusal to short sentences with one next step each. | Frontend | Every mapped code has a test |
| P4-07 | **QA and native UAT.** Run the six-step journey in Simple Mode on Linux against the fake API; restart; save Markdown; repeat the task 3 times in a new conversation (repeat use). | QA | Report with PASS / FAIL / NOT RUN / BLOCKED |

Order: P4-02 and P4-05 (backend) and P4-01 in parallel → P4-03, P4-04 → P4-06 → P4-07.

## Decisions needed
1. **Simple Mode default.** Recommendation: Simple on first run, switch in Settings. Alternative: ask at first run.
2. **Profiles.** Recommendation: the 3 built-in profiles above, not editable in Phase 04. Alternative: 1 profile only.
3. **Key check.** Recommendation: `GET /v1/models` (free, verified against the docs before implementation). Alternative: no check, only on first send.
4. **Markdown scope.** Recommendation: both one reply and the whole conversation; no copy into the workspace folder unless the user picks it. Alternative: whole conversation only.
5. **Real-API UAT.** The Phase 03 waiver still applies. The Phase 04 gate says "validate API key onboarding", which needs a real key. Recommendation: build and test against the fake API, and mark the real-API step and the researcher pilot NOT RUN until a key and a pilot participant exist. **Phase 04 cannot be fully closed without them.**
6. **Pilot user.** The gate needs a researcher, not the developer. Recommendation: a scripted moderated session with one researcher after the build; until then, the gate stays open.

## Constraints
- No new dependencies expected (`rfd`, `reqwest`, `keyring` are already there). If one is needed, it gets an ADR first.
- No paid inference in tests or CI; the key check uses a free endpoint and the fake server.
- The key stays write-only over IPC. Saved files are written only to a path the user chose.
- Migration 0004 is additive and nullable; the Phase 03 upgrade path is tested.
- Local gates as in Phase 03, then one push and `workflow_dispatch` with approval.

## Risks
- Without a real key and a real researcher, the gate can only be partly met (decisions 5 and 6).
- F1 (Codex app-server) and F5 (bundle > 500 kB) remain open; Simple Mode hides Terminal but does not fix F1.
- macOS UAT is still NOT RUN; the Mac mini M2 is not available.
