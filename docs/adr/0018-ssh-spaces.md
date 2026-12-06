# ADR 0018: Spaces with SSH hosts

Status: Accepted (2026-12-07)

## Context
Spaces (formerly Sessions/Terminal) should list the local computer and remote machines such as
VPSs, like herdr. Orkivo must not collect credentials (AGENTS.md) and already has local shell
panes with splits, tabs and re-attach after a webview reload.

## Decision
- A remote pane is the system `ssh` client in a local PTY: `ssh -t [-p port] -- destination`,
  argument array only. Keys, passwords, 2FA, host-key verification and `~/.ssh/config` stay
  with `ssh`; Orkivo stores only name, destination and port (`ssh_hosts`, migration 0013).
- Destination is `[user@]host` from `[A-Za-z0-9._-]`, never starting with `-`, and follows `--`,
  so it cannot inject ssh options. Port is 1-65535.
- SSH panes are shell panes: not in session history, re-attached after reload, stopped as
  orphans, stopped when their tab closes.
- The sidebar lists Spaces → Local, each host, Add host. Each tab belongs to one space.
- Remote tabs are shell-only in this phase: no agent launch, Files, Changes or branch.

## Consequences
- Agents on a remote host run only when typed in the remote shell; Orkivo accounts, usage,
  model lists and Working detection do not apply there yet.
- Requires an `ssh` client on PATH. Removing a host closes its tabs.
- Next: remote agent launch with account isolation, remote Files/Changes over ssh.
