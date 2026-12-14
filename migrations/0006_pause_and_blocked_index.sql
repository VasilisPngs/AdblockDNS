ALTER TABLE settings ADD COLUMN paused_until INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS queries_blocked ON queries (id DESC) WHERE action = 'block';
