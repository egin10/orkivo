# ADR 0004: PTY spike and IPC surface

Status: Accepted for Phase 00; partly superseded by ADR 0005 (demo command, kill(1), JSON byte arrays, no backpressure) · Date: 2026-12-05

## Decision
- portable-pty 0.9 (ConPTY on Windows). Core `PtySession` takes an argv array plus a cwd and validates rows/cols (1–1000). Output is read on a dedicated thread in 4 KiB chunks with sequence numbers.
- Cancel on Unix kills the whole process group (the child is a session leader), verified by a test that a background grandchild does not survive. Spike shortcut: this uses `kill(1)` rather than unsafe libc. Windows job objects are not implemented.
- IPC exposes **no generic command execution**. The only PTY program is a fixed, harmless `sh` read/echo loop (`start_demo_session`). The UI cannot choose argv or cwd. Input is capped at 64 KiB per call.
- Output is streamed over a Tauri `Channel` as `{kind:"output", seq, data:number[]}` (raw bytes, so multibyte UTF-8 split across chunks stays intact) and ends with `{kind:"exit", code}`.
- Errors cross IPC as `{code, message}` with stable codes `INVALID_INPUT | NOT_FOUND | STORAGE | IO`.
- On app exit all sessions are cancelled (alpha policy; confirmation dialog deferred).
- Capabilities: only `core:default`. The CSP restricts scripts to `'self'`. Styles allow `'unsafe-inline'` because xterm.js and the UI primitives set inline styles. xterm link handling is not enabled.

## Known limits (Phase 01)
No backpressure: Channel sends are unbounded. Byte arrays as JSON numbers are about 3–4× larger than the raw bytes. The session lock is held during writes. The PTY demo is not available on Windows.
