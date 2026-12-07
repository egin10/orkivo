-- The Anthropic API-key chat and its agent library were replaced by Chats through the provider
-- CLIs (ADR 0020); their records are removed.
DROP TABLE IF EXISTS chat_exports;
DROP TABLE IF EXISTS chat_attachments;
DROP TABLE IF EXISTS chat_messages;
DROP TABLE IF EXISTS conversations;
DROP TABLE IF EXISTS library_items;
