CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 1,
  log_enabled INTEGER NOT NULL DEFAULT 1,
  resolver TEXT NOT NULL DEFAULT 'https://cloudflare-dns.com/dns-query'
);

INSERT INTO settings (id) VALUES (1);

CREATE TABLE sources (
  url TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

INSERT INTO sources (url, name, created_at)
VALUES ('https://cdn.jsdelivr.net/gh/hagezi/dns-blocklists@latest/adblock/pro.mini.txt', 'HaGeZi''s Multi PRO mini (best for browser/mobile ad blockers)', 0);

CREATE TABLE rules (
  host TEXT PRIMARY KEY,
  action TEXT NOT NULL CHECK (action IN ('allow', 'block')),
  created_at INTEGER NOT NULL
);

CREATE TABLE devices (
  token TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER
);

CREATE TABLE queries (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  token TEXT,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  action TEXT NOT NULL,
  source TEXT NOT NULL,
  rule TEXT,
  ms INTEGER
);

CREATE TABLE errors (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  message TEXT NOT NULL,
  stack TEXT,
  route TEXT,
  agent TEXT
);

CREATE INDEX errors_at ON errors (at);
