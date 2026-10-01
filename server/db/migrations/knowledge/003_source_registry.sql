ALTER TABLE knowledge.sources
  ADD COLUMN IF NOT EXISTS classification TEXT NOT NULL DEFAULT 'candidate_unverified'
    CHECK (classification IN ('current', 'historical', 'reference', 'candidate_unverified'));
-- statement-breakpoint
CREATE INDEX IF NOT EXISTS sources_registry_classification
  ON knowledge.sources (classification, access_class, active);
-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.source_acquisition_attempts (
  acquisition_attempt_id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES knowledge.sources(source_id),
  requested_url TEXT NOT NULL,
  final_url TEXT,
  status TEXT NOT NULL CHECK (status IN ('succeeded', 'failed', 'manual_review')),
  http_status INTEGER,
  content_type TEXT,
  byte_length BIGINT CHECK (byte_length IS NULL OR byte_length >= 0),
  content_hash_sha256 TEXT REFERENCES knowledge.content_objects(content_hash_sha256),
  redirect_chain JSONB NOT NULL DEFAULT '[]'::JSONB,
  whitelist_result TEXT NOT NULL CHECK (whitelist_result IN ('approved', 'rejected', 'manual_review')),
  error_code TEXT,
  error_summary TEXT,
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB
);
-- statement-breakpoint
CREATE INDEX IF NOT EXISTS source_acquisition_attempts_source_lookup
  ON knowledge.source_acquisition_attempts (source_id, attempted_at DESC);
-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.source_conflicts (
  conflict_id TEXT PRIMARY KEY,
  topic_key TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  resolution_status TEXT NOT NULL DEFAULT 'requires_live_verification'
    CHECK (resolution_status IN ('requires_live_verification', 'historical_only', 'conflict', 'resolved_by_authority')),
  public_safe BOOLEAN NOT NULL DEFAULT TRUE,
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.source_conflict_sources (
  conflict_id TEXT NOT NULL REFERENCES knowledge.source_conflicts(conflict_id),
  source_id TEXT NOT NULL REFERENCES knowledge.sources(source_id),
  relationship_role TEXT NOT NULL,
  PRIMARY KEY (conflict_id, source_id, relationship_role)
);
