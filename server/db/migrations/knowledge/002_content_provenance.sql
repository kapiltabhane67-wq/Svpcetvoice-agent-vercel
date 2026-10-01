CREATE TABLE IF NOT EXISTS knowledge.content_objects (
  content_hash_sha256 TEXT PRIMARY KEY CHECK (content_hash_sha256 ~ '^[0-9a-f]{64}$'),
  mime_type TEXT,
  byte_length BIGINT CHECK (byte_length IS NULL OR byte_length >= 0),
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB
);
-- statement-breakpoint
INSERT INTO knowledge.content_objects (content_hash_sha256, mime_type)
SELECT DISTINCT content_hash_sha256, mime_type
FROM knowledge.source_versions
ON CONFLICT (content_hash_sha256) DO NOTHING;
-- statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'source_versions_content_object_fk'
      AND conrelid = 'knowledge.source_versions'::regclass
  ) THEN
    ALTER TABLE knowledge.source_versions
      ADD CONSTRAINT source_versions_content_object_fk
      FOREIGN KEY (content_hash_sha256)
      REFERENCES knowledge.content_objects(content_hash_sha256);
  END IF;
END
$$;
-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.source_discoveries (
  discovery_id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES knowledge.sources(source_id),
  version_id TEXT REFERENCES knowledge.source_versions(version_id),
  original_url TEXT NOT NULL,
  discovered_from_url TEXT,
  website_section TEXT,
  discovery_method TEXT NOT NULL,
  discovered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB
);
-- statement-breakpoint
CREATE INDEX IF NOT EXISTS source_discoveries_source_lookup
  ON knowledge.source_discoveries (source_id, version_id);
-- statement-breakpoint
CREATE INDEX IF NOT EXISTS source_discoveries_origin_lookup
  ON knowledge.source_discoveries (original_url, discovered_from_url);
-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.source_applicability (
  applicability_id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES knowledge.sources(source_id),
  version_id TEXT REFERENCES knowledge.source_versions(version_id),
  scope_type TEXT NOT NULL,
  scope_key TEXT NOT NULL,
  rationale TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- statement-breakpoint
CREATE INDEX IF NOT EXISTS source_applicability_scope_lookup
  ON knowledge.source_applicability (scope_type, scope_key, source_id);
-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.source_relationships (
  relationship_id TEXT PRIMARY KEY,
  from_source_id TEXT NOT NULL REFERENCES knowledge.sources(source_id),
  to_source_id TEXT NOT NULL REFERENCES knowledge.sources(source_id),
  relationship_type TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (from_source_id <> to_source_id)
);
-- statement-breakpoint
CREATE INDEX IF NOT EXISTS source_relationships_lookup
  ON knowledge.source_relationships (from_source_id, to_source_id, relationship_type);
