-- Phase 07 (ADR 0009): which session a shared, watched or remote-stop event was about.
ALTER TABLE host_audit ADD COLUMN session_id TEXT;
