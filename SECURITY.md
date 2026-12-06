# Security Policy

## Reporting a vulnerability

Please report security issues privately through [GitHub Security Advisories](https://github.com/egin10/orkivo/security/advisories/new). Do not open a public issue.

Include the Orkivo version, operating system, steps to reproduce and the impact you expect. You will receive an acknowledgement as soon as possible, and fixes are released before details are made public.

## Scope

Orkivo runs provider CLIs (Claude Code, Codex) and shells on your machine and can connect to SSH hosts you add. Relevant reports include, for example:

- IPC commands that accept unvalidated input or reach outside their intended folder;
- ways to inject options or commands into the processes Orkivo launches (including `ssh`);
- credentials or API keys exposed in logs, events, storage or the UI;
- weaknesses in the Host pairing, transport or remote stop/monitoring features.

Selecting a workspace folder is not a sandbox: agents and shells have your user's permissions. Issues in provider CLIs themselves should be reported to their vendors.
