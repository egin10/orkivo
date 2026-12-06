# ADR 0011: Accounts through an external CLI

Status: Superseded by ADR 0013 (2026-12-06) · Date: 2026-12-06

Orkivo briefly managed Claude accounts and plugin sync by calling an external, separately installed CLI. That integration was removed before release: Orkivo now keeps its own account registry (`accounts` table, migration 0010) and has no runtime dependency on another tool. See ADR 0013.
