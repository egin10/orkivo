-- ADR 0018: SSH hosts shown under Spaces. Only the connection target is stored; keys,
-- passwords and host verification stay with the system `ssh` client.
CREATE TABLE ssh_hosts (
    id          TEXT PRIMARY KEY NOT NULL,
    name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
    destination TEXT NOT NULL,
    port        INTEGER,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
