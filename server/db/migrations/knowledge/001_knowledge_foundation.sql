CREATE TABLE IF NOT EXISTS knowledge.settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.sources (
  source_id TEXT PRIMARY KEY,
  canonical_uri TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  source_type TEXT NOT NULL,
  authority_group TEXT NOT NULL,
  trusted_domain TEXT,
  access_class TEXT NOT NULL DEFAULT 'public'
    CHECK (access_class IN ('public', 'restricted_pii', 'restricted_internal')),
  public_retrieval BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (NOT public_retrieval OR access_class = 'public')
);
-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.source_versions (
  version_id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES knowledge.sources(source_id),
  version_key TEXT NOT NULL,
  content_hash_sha256 TEXT NOT NULL CHECK (content_hash_sha256 ~ '^[0-9a-f]{64}$'),
  academic_year TEXT,
  source_date DATE,
  status TEXT NOT NULL DEFAULT 'candidate_unverified'
    CHECK (status IN ('candidate_unverified', 'current', 'historical', 'inactive', 'failed')),
  original_url TEXT,
  final_url TEXT,
  file_name TEXT,
  mime_type TEXT,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  ingested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  activated_at TIMESTAMPTZ,
  superseded_at TIMESTAMPTZ,
  UNIQUE (source_id, content_hash_sha256)
);
-- statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS source_versions_one_active_per_source
  ON knowledge.source_versions (source_id)
  WHERE is_active;
-- statement-breakpoint
CREATE INDEX IF NOT EXISTS source_versions_current_lookup
  ON knowledge.source_versions (source_id, academic_year, status, is_active);
-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.source_authority_rules (
  authority_rule_id BIGSERIAL PRIMARY KEY,
  topic_key TEXT NOT NULL,
  field_key TEXT NOT NULL DEFAULT '*',
  academic_year TEXT NOT NULL DEFAULT '*',
  authority_group TEXT NOT NULL,
  source_id TEXT REFERENCES knowledge.sources(source_id),
  priority SMALLINT NOT NULL CHECK (priority > 0),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  rationale TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS source_authority_rules_unique_scope
  ON knowledge.source_authority_rules (
    topic_key,
    field_key,
    academic_year,
    authority_group,
    COALESCE(source_id, '*')
  );
-- statement-breakpoint
CREATE INDEX IF NOT EXISTS source_authority_rules_resolution
  ON knowledge.source_authority_rules (topic_key, field_key, academic_year, priority)
  WHERE active;
-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.ingestion_runs (
  ingestion_run_id TEXT PRIMARY KEY,
  source_id TEXT REFERENCES knowledge.sources(source_id),
  version_id TEXT REFERENCES knowledge.source_versions(version_id),
  status TEXT NOT NULL CHECK (status IN ('started', 'succeeded', 'partially_succeeded', 'failed')),
  total_pages INTEGER NOT NULL DEFAULT 0 CHECK (total_pages >= 0),
  extracted_pages INTEGER NOT NULL DEFAULT 0 CHECK (extracted_pages >= 0),
  ocr_pages INTEGER NOT NULL DEFAULT 0 CHECK (ocr_pages >= 0),
  failed_pages INTEGER NOT NULL DEFAULT 0 CHECK (failed_pages >= 0),
  structured_fact_count INTEGER NOT NULL DEFAULT 0 CHECK (structured_fact_count >= 0),
  chunk_count INTEGER NOT NULL DEFAULT 0 CHECK (chunk_count >= 0),
  error_summary TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);
