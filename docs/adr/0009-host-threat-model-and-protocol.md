# ADR 0009: Orkivo Host threat model and protocol

Status: Accepted (human review, 2026-12-06) · Date: 2026-12-06

## Context
- Phase 07 evaluates remote monitoring and control of sessions through a private-network pilot (docs/PHASE_07_PLAN.md, all recommendations approved).
- This is the first time Orkivo accepts input from the network. An agent session is a terminal that can run commands, so access to it is equivalent to access to the user's account on that machine.
- Approved scope: the Host runs inside the desktop app; the client is the same desktop app; remote actions are monitoring and Stop only; Tailscale is set up by the user and is never called by Orkivo.

## Assets
1. **Session output:** it can contain source code, file contents and secrets that an agent printed.
2. **Session control:** Stop is the only remote action in this phase. Keystroke input is out of scope, because it would let a remote device run commands.
3. **Pairing secrets:** device keys and the host's TLS private key.
4. **The audit log:** its integrity, so the user can see what happened.

## Attackers
| Attacker | Example | Main control |
|---|---|---|
| Another device on the tailnet or LAN | A shared tailnet, a compromised peer | No access without pairing; binding to all interfaces refused |
| A network observer | Wi-Fi, a misconfigured route | TLS with a pinned certificate, independent of Tailscale |
| A stolen or lost paired device | A laptop left unlocked | Revocation per device, effective at once; scopes; audit |
| Brute force on the pairing code | Scripted guesses | One-time code, short lifetime, attempt limit |
| Malicious content in session output | Escape sequences, links | Output stays untrusted data in the client terminal (existing rule: no unsafe hyperlinks or actions) |
| Web pages or other local apps | Requests to the listener from a browser | No HTTP API; WebSocket upgrade requires a device key; `Origin` must be absent |

Out of scope: an attacker who already controls the host machine or the user's account. Orkivo cannot defend against that.

## Decision (proposed)

### Listener
- **Off by default.** A setting turns it on. It closes when the app closes or the setting is turned off.
- **Binds to one address the user chooses**, for example the machine's Tailscale IP. `0.0.0.0`, `::` and any address that is not configured on a local interface are refused. Loopback is allowed only in tests.
- **One port, WebSocket over TLS, no plain HTTP routes.**

### Transport and host identity
- On first enable, the host generates a self-signed certificate (`rcgen`) and stores the private key in the OS credential store, like the API key. It never stores it in SQLite or logs.
- During pairing, the client records the SHA-256 fingerprint of that certificate. Later connections accept only that fingerprint (pinning). There is no system CA trust and no hostname check.
- TLS through `rustls` with `tokio-rustls`, both already in `Cargo.lock` through `reqwest`.

### Pairing
1. On the host, the user clicks **Pair a device**. The host shows a one-time code of 8 characters from an unambiguous alphabet (about 40 bits) together with the address and the certificate fingerprint.
2. The client connects, compares the fingerprint the user confirms, and sends the code and a device name.
3. If the code matches, the host creates a device record and a random 256-bit device key. It returns the key once. The host stores only a SHA-256 hash of the key; the client stores the key in its OS credential store.
4. Each code can be used once and expires after 5 minutes. After 5 wrong attempts the code is cancelled. Only one code is active at a time.

### Requests
- Every connection authenticates with the device key in the first message, within 5 seconds, or it is closed. The key is never placed in a URL.
- Each device has **scopes**: `monitor` (default) and `stop` (only if the user ticks it during pairing or later).
- A session is visible only if the user marked it **shared**. Nothing is shared by default, and the mark is cleared when the session ends.
- Messages are typed JSON with a size limit (64 KiB in, output frames sized like the existing IPC frames). Unknown message types close the connection.
- **Rate limits:** 1 connection per device, 10 connection attempts per minute per address, 1 Stop per second.
- **Backpressure:** each remote viewer has its own bounded buffer. A slow client loses frames and gets a "lagged" notice, so it never stalls the session or other viewers.

### Revocation
- Revoking a device deletes its key hash and closes its open connection at once.
- Turning the Host off closes all connections. Re-enabling keeps paired devices unless the user chooses **Forget all devices**, which also generates a new certificate.

### Audit
- A local table records: code created, pairing succeeded or failed, device revoked, connection opened or closed (address, device), session shared or unshared, remote Stop, and authentication failures.
- It never records session output, keys or codes. Settings shows the log, and it is included in Phase 06's "Delete all Orkivo data".
- Retention: the last 10,000 rows.

### New dependencies (to add only after this ADR is approved)
| Crate | Version | Why |
|---|---|---|
| `tokio-tungstenite` | 0.30 | WebSocket server and client over a tokio stream |
| `rcgen` | 0.14 | Generate the host's self-signed certificate |
| `tokio-rustls`, `rustls` | 0.26, 0.23 (already in the lockfile) | TLS; becomes a direct dependency |

Versions come from crates.io on 2026-12-06. The exact feature flags and the crypto provider (`aws-lc-rs`, matching what `reqwest` already uses; checked when added in P7-02) are checked when they are added. `cargo audit` must stay clean.

## Alternatives
- **Tailscale encryption only, plain WebSocket.** Rejected: ARCHITECTURE asks for application-level authentication, and a misconfigured route would expose the terminal in clear text.
- **Tailscale identity (`tailscale whois`) instead of pairing.** Rejected for now: it would need Orkivo to call Tailscale, which decision 5 rules out, and it ties Orkivo to one network product.
- **A browser client served by the host.** Rejected (decision 2): it puts remote content next to a privileged surface.
- **Remote keystrokes.** Deferred (decision 3) until this model has been reviewed and the pilot has run.
- **Mutual TLS with client certificates.** Stronger, but more moving parts for the pilot. Can replace device keys later with the same pairing flow.

## Consequences
- A new trust boundary: host ↔ client. Every message from the network is validated like IPC input.
- Two new crates and one new direct dependency. They are added only after this ADR is approved.
- One migration: tables for devices and the audit log, plus a `shared` flag on sessions (additive).
- Windows hosts stay out of scope (PTY cleanup deferred). macOS hosts are not tested natively (P6-07 BLOCKED).
