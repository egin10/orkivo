# ADR 0005: Session engine, flow control and executable trust

Status: Accepted for Phase 01 (pending human review) · Date: 2026-12-06 · Supersedes parts of ADR 0004

## Decision
- **Supervisor (`orkivo-core::session`).** States CREATED → STARTING → RUNNING → STOPPING → EXITED/FAILED, validated by `SessionState::can_become`. Each transition is persisted under the session's own state lock, so the order in the DB matches the order in memory. On startup, records still marked active become INTERRUPTED.
- **Per-session threads:** reader, forwarder, writer and waiter. The global session map is locked only for lookup, insert and remove, never during I/O. The input queue is bounded (64 entries); when it is full, writes return `INPUT_BUSY` instead of blocking.
- **Backpressure:**
  - The reader feeds a bounded channel (16 × 4 KiB). The forwarder keeps at most `ack_window` (512 KiB) un-acked bytes in flight.
  - The UI acks cumulative bytes after xterm has rendered them, batched about every 16 ms.
  - When the UI stops acking, the reader blocks, the kernel PTY buffer fills and the child blocks on write. Memory stays bounded.
  - Scrollback is a 1 MiB ring used to re-attach (`attach_session`).
- **Output transport:** raw `Channel` frames `[seq u64 LE][bytes]`, which arrive as an ArrayBuffer in JS. No base64 dependency, and no JSON number arrays as in Phase 00. State and exit events are JSON with camelCase fields.
- **Cancellation (Unix):**
  - Stop sends SIGTERM to the process group via `rustix::process::kill_process_group`, which replaces the `kill(1)` shortcut. If the session has not ended after the grace period (3 s), it sends SIGKILL.
  - When the leader exits, the rest of its process group is killed (no orphans).
  - App exit stops all sessions, bounded to 5 s.
  - A process that calls `setsid` itself escapes the group. This is a documented limitation.
- **Executable trust:**
  - The path is resolved with `canonicalize`. It must be a regular, executable file, and the file and every ancestor directory must be owned by the user or root and not group/world-writable. Root-owned sticky directories such as `/tmp` are allowed.
  - On macOS, write access for the `admin` group (gid 80) is also allowed, because Homebrew on Apple Silicon creates `/opt/homebrew/bin` that way. Admin members can `sudo`, so this is close to root ownership; the difference is that a process running as another admin user can replace the file without a password. On single-user Macs this changes nothing. Any other group-writable or world-writable file or directory is still rejected.
  - The user confirms the executable once. The canonical path and a metadata fingerprint (dev, inode, size, mtime, ctime) are stored in `connection_profiles`.
  - Every launch re-checks the policy and the fingerprint, failing with `EXECUTABLE_CHANGED` if they no longer match. Any metadata change, including `chmod` (which changes ctime), requires re-confirmation; this is deliberately conservative.
  - Limits: script launchers are checked, but not their interpreter (for example `codex.js` runs via `node`). There is a short window between the check and the spawn. The Windows policy is deferred.
- **IPC surface:** `start_session` takes only a workspace id and a profile id. argv is built by the adapter, and the cwd is the stored workspace folder. The Phase 00 demo command has been removed.
- **Exit code:** a session killed by a signal is stored with exit code 1 (portable-pty behaviour). The signal name is reported in the Exit event but not persisted.

## Alternatives
- `nix` instead of `rustix` for signals.
- SHA-256 for the fingerprint: stronger, but adds a crate and about 0.3 s per launch for binaries over 100 MB.
- An unbounded channel with dropped output: rejected, because it loses data.
