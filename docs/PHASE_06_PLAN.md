# Phase 06 Plan: Stabilization · Public Beta

For current product scope and acceptance gates, see the [roadmap](ROADMAP.md) and [ADR 0013](adr/0013-open-source-provider-profiles.md).

Status: Approved (all recommendations, 2026-12-06) · Date: 2026-12-06 · Base: `39e1100`

## Exit gate (ROADMAP)
Both modes are stable on advertised platforms. Native UAT, privacy controls, export and deletion, and verified installers.

PRD (Public Beta):
- Linux x64 and macOS ARM64 are the initial targets. Windows x64 and macOS Intel need separate native validation before they are advertised.
- Accessible navigation, local history export and deletion, install/uninstall documentation.
- No outbound telemetry by default. Export and deletion cover Orkivo-managed data and explain what the provider keeps.

## What already exists
- **Deletion:** workspaces can be deleted, and the database cascades to conversations, messages, attachments and exports. There is no way to delete a single conversation, and no "delete all my data".
- **Export:** one conversation or reply as Markdown (Phase 04). There is no export of all history.
- **Installers:** `tauri.conf.json` has `bundle.targets: "all"`, but no installer has ever been built, signed or tested. CI does not build bundles.
- **CI:** passes on Linux, macOS and Windows (build and tests only).
- **Not yet validated:** macOS native UAT (the Mac mini M2 has never been available). On Windows, PTY and process-tree cleanup were deferred.
- **Open findings:** F1 (Codex cleanup), F5 (bundle > 500 kB), F6 (unexplained close), F8 (app-server network calls).

## Proposed work
| ID | Task | Owner | Acceptance |
|---|---|---|---|
| P6-01 | **Delete a conversation.** In History, with a confirmation. Deletes the rows; never touches the user's documents or exported files. | Backend + Frontend | Tests for the cascade and that user files remain |
| P6-02 | **Privacy page in Settings.** Plain text, three parts: what Orkivo stores and where (data folder path), what goes to Anthropic, what Anthropic keeps (link to their policy as text). "Export all history" (one Markdown file per conversation, written into a folder the user picks) and "Delete all Orkivo data" (database rows and the saved key, with a typed confirmation; documents and exports are left alone). | Backend + Frontend | Tests for both. After deleting, the app is in first-run state |
| P6-03 | **Accessibility pass.** Keyboard-only run through both modes, focus order, labels, contrast. Fix what is found; findings that need a redesign are listed, not fixed. | Frontend + QA | Checklist in the report; axe-style checks in the tests where cheap |
| P6-04 | **F1 fix: session-wide cleanup.** On Stop and on app exit, kill every process in the agent's session, not just its process group (ADR 0008). Linux and macOS; Windows stays deferred. | Backend | A test with a child in its own group: nothing is left after Stop |
| P6-05 | **F6 and stability.** Release build soak: two hours of mixed use on Linux with the fake API; check memory against the 350 MiB target, crashes and logs. | QA | Numbers in the report; F6 reproduced or downgraded |
| P6-06 | **Installers (Linux).** Build `.deb` and AppImage locally and install, run, uninstall them on this machine. Write the install and uninstall docs, including where the data stays after uninstall. CI builds the bundles as artifacts (`workflow_dispatch` only). | Backend + QA | Install, run and uninstall PASS on Linux; docs in README |
| P6-07 | **macOS ARM64.** Unsigned `.dmg` from CI plus native UAT on the Mac mini M2. Signing and notarization need an Apple Developer account. | QA + human | **BLOCKED** until the Mac and an account are available |
| P6-08 | **Release QA.** Native UAT in both modes on Linux with the release build, local gates, CI. | QA | Report with PASS / FAIL / NOT RUN / BLOCKED |

Order: P6-01, P6-04 → P6-02 → P6-03 → P6-06 → P6-05 → P6-08. P6-07 whenever the hardware is available.

## Decisions needed
1. **Advertised platforms.** Recommendation: Linux x64 only for this Beta. macOS ARM64 is added when P6-07 passes. Alternative: wait for macOS before calling it Beta.
2. **Linux formats.** Recommendation: `.deb` and AppImage; no `.rpm`, because it cannot be tested here.
3. **Code signing.** Recommendation: none in Phase 06. Linux needs none; for macOS, record it as BLOCKED. Signing keys and accounts are a human action.
4. **"Delete all data" scope.** Recommendation: Orkivo's database and the saved API key. Never the user's documents, exported Markdown files or Codex/Claude CLI data. The uninstall docs explain how to remove the data folder by hand.
5. **Export all history format.** Recommendation: Markdown per conversation (reusing `to_markdown`). Alternative: one JSON file (machine-readable, new format).
6. **Release and publish.** Recommendation: no GitHub release or tag in Phase 06 without your separate approval. Installers stay as CI artifacts.

## Constraints
- No new dependencies expected; Tauri's bundler is already there. If AppImage tooling needs one, record it in an ADR first.
- No sudo. Installing the `.deb` needs root, so you run that step yourself with the command I give.
- No paid inference. No telemetry.
- Migrations stay additive (probably none needed).

## Risks
- macOS cannot be validated here, so Beta may be Linux-only (decision 1).
- P6-04 is not proven on macOS until P6-07.
- The memory target (350 MiB) was met only barely in Phase 02; the soak may show drift.
