-- Phase 04: built-in agent profile per conversation (NULL = no system prompt, the Phase 03
-- behaviour) and a record of Markdown files the user saved.
ALTER TABLE conversations ADD COLUMN profile TEXT;

CREATE TABLE chat_exports (
    id              TEXT PRIMARY KEY NOT NULL,
    conversation_id TEXT NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
    message_id      TEXT REFERENCES chat_messages (id) ON DELETE CASCADE,
    path            TEXT NOT NULL,
    created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_chat_exports_conversation ON chat_exports (conversation_id);
