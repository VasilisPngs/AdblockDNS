CREATE INDEX devices_created_at ON devices (created_at);
CREATE INDEX rules_created_at ON rules (created_at DESC);
CREATE INDEX sources_created_at ON sources (created_at, url);
CREATE INDEX queries_at ON queries (at);
