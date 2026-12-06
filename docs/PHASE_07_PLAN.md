# Phase 07 Plan: Orkivo Host (evaluation)

For current product scope and acceptance gates, see the [roadmap](ROADMAP.md) and [ADR 0013](adr/0013-open-source-provider-profiles.md).

Status: Approved (all recommendations, 2026-12-06) · Date: 2026-12-06 · Base: `0aa6730`

## Exit gate (ROADMAP)
Evaluate remote monitoring and control of sessions on user-owned machines through a private-network pilot.

ARCHITECTURE (Host): authenticated device pairing, encrypted connection, scoped session access, explicit remote approval and revocation, reconnect, audit, quotas. Start with a private Tailscale network for the pilot, and still authenticate application requests. "Future remote host ↔ client" is listed as a trust boundary.

PRD: Remote Host is a product hypothesis. A paid/commercial launch needs validated remote security first.

## What already exists
- **Session supervisor** (`session.rs`): it starts and stops PTY sessions, streams output with an acknowledgement window (backpressure), and records state in SQLite. The core has no Tauri dependency, so a Host can reuse it.
- **No network server, pairing, remote auth or audit log.** The desktop app only talks to Anthropic over HTTPS.
- **Session-wide kill** works on Linux and passes on macOS CI (Phase 06), so a remote Stop can rely on it.

## Proposed work
This phase is an evaluation: an ADR, a spike and a small pilot. It is not a feature release.

| ID | Task | Owner | Acceptance |
|---|---|---|---|
| P7-01 | **ADR 0009: Host threat model and protocol.** Assets (terminal output, keystrokes into an agent, which can run commands), attackers (other devices on the tailnet, a stolen paired device, a malicious page in the client webview), and controls: pairing, per-device keys, scopes, revocation, audit, rate limits. Transport choice and new crates, with versions checked against official docs. | Backend | ADR reviewed by you before any code |
| P7-02 | **Host listener (spike, behind a setting that is off by default).** It runs in the desktop app (no separate daemon yet) and listens only on a chosen address. It refuses every request without a paired device key. | Backend | Tests: unpaired request refused; listener off by default; binding to `0.0.0.0` refused |
| P7-03 | **Pairing and revocation.** A one-time code shown on the host, entered on the client, expires after a few minutes, and can be used once. The host lists paired devices, and you can revoke each one. | Backend + Frontend | Tests: expired or reused code refused; revoked device refused at once, including open connections |
| P7-04 | **Read-only monitoring.** A paired client sees the session list and live output of sessions you have marked as shared. Nothing is shared by default. | Backend + Frontend | Tests: unshared session invisible; output stays bounded under a slow client |
| P7-05 | **Remote Stop only (control).** One control action: Stop. The host shows who stopped what. Keystroke input stays out of scope (decision 3). | Backend + Frontend | Test: Stop from a paired device with the scope works; without the scope it is refused; audit row written |
| P7-06 | **Audit log.** Pairing, revocation, connections, and every remote action are stored locally and shown in Settings. Output content is never logged. | Backend + Frontend | Tests for each event type; no session output in the log |
| P7-07 | **Private-network pilot.** Two of your machines on your own Tailscale tailnet: monitor a session and stop it remotely, then revoke the device. | QA + human | PASS / FAIL in the report. Needs you: two machines and Tailscale already set up by you |

Order: P7-01 → (your review) → P7-02 → P7-03 → P7-06 → P7-04 → P7-05 → P7-07.

## Decisions needed
1. **Transport.** Recommendation: WebSocket over TLS with a self-signed host certificate whose fingerprint is pinned during pairing. This adds new crates (WebSocket server and TLS), recorded in ADR 0009. Alternative: rely on Tailscale's encryption alone. Rejected as the only layer, because ARCHITECTURE says to still authenticate application requests.
2. **Client.** Recommendation: the same desktop app has a "Connect to a host" view. No web or mobile client (no mobile code, PRD). Alternative: a browser page served by the host. That would mean untrusted remote content near a privileged surface.
3. **Control scope.** Recommendation: monitoring plus Stop only in Phase 07. Remote keystrokes let a remote device run commands through the agent, so they wait until the pilot and the threat model are reviewed.
4. **Process model.** Recommendation: the Host runs inside the desktop app while it is open. A headless daemon (which would survive closing the app) is a later decision.
5. **Tailscale.** Recommendation: Orkivo does not install, configure or call Tailscale. You set up the tailnet. Orkivo only binds to the address you choose and checks the peer with its own pairing.

## Constraints
- New dependencies only after ADR 0009 is approved. No cloud, registration or billing code.
- No sudo, no global installs, no changes to your Tailscale settings or account.
- No paid inference. Sessions in tests use shell commands, as in earlier phases.
- The listener is off by default. Closing the app closes it.

## Risks
- This is the first time Orkivo accepts network input. A mistake in authentication exposes terminals that can run commands, so P7-01 comes first and gets your review.
- The pilot needs two machines on a tailnet. If that is not available, P7-07 is BLOCKED and the gate is not met.
- Windows hosts stay out of scope (PTY cleanup deferred).
