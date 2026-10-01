CREATE EXTENSION IF NOT EXISTS vector;
-- statement-breakpoint
CREATE SCHEMA IF NOT EXISTS knowledge;
-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.schema_migrations (
  version TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  checksum_sha256 TEXT NOT NULL CHECK (checksum_sha256 ~ '^[0-9a-f]{64}$'),
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
