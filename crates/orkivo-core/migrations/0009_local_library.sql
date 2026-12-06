CREATE TABLE library_items (
    id TEXT PRIMARY KEY NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('agent', 'skill', 'plugin')),
    name TEXT NOT NULL,
    content TEXT NOT NULL,
    UNIQUE (kind, name COLLATE NOCASE)
);

ALTER TABLE conversations ADD COLUMN custom_agent_name TEXT;
ALTER TABLE conversations ADD COLUMN custom_agent_system TEXT;
