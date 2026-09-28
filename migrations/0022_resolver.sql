ALTER TABLE settings ADD COLUMN resolver TEXT NOT NULL DEFAULT 'https://cloudflare-dns.com/dns-query';
