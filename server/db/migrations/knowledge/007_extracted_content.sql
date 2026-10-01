ALTER TABLE knowledge.ingestion_runs
  ADD COLUMN IF NOT EXISTS pipeline_version TEXT,
  ADD COLUMN IF NOT EXISTS source_kind TEXT
    CHECK (source_kind IS NULL OR source_kind IN ('pdf', 'html')),
  ADD COLUMN IF NOT EXISTS acquired_content_hash_sha256 CHAR(64)
    CHECK (acquired_content_hash_sha256 IS NULL OR acquired_content_hash_sha256 ~ '^[0-9a-f]{64}$'),
  ADD COLUMN IF NOT EXISTS native_pages INTEGER NOT NULL DEFAULT 0 CHECK (native_pages >= 0),
  ADD COLUMN IF NOT EXISTS weak_pages INTEGER NOT NULL DEFAULT 0 CHECK (weak_pages >= 0),
  ADD COLUMN IF NOT EXISTS total_characters BIGINT NOT NULL DEFAULT 0 CHECK (total_characters >= 0),
  ADD COLUMN IF NOT EXISTS access_class TEXT NOT NULL DEFAULT 'public'
    CHECK (access_class IN ('public', 'restricted_pii', 'restricted_internal')),
  ADD COLUMN IF NOT EXISTS public_retrieval BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS error_code TEXT,
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::JSONB;

-- statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'source_versions_version_source_key') THEN
    ALTER TABLE knowledge.source_versions
      ADD CONSTRAINT source_versions_version_source_key UNIQUE (version_id, source_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ingestion_runs_version_source_fk') THEN
    ALTER TABLE knowledge.ingestion_runs
      ADD CONSTRAINT ingestion_runs_version_source_fk
      FOREIGN KEY (version_id, source_id)
      REFERENCES knowledge.source_versions(version_id, source_id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ingestion_runs_version_requires_source_check') THEN
    ALTER TABLE knowledge.ingestion_runs
      ADD CONSTRAINT ingestion_runs_version_requires_source_check
      CHECK (version_id IS NULL OR source_id IS NOT NULL);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ingestion_runs_public_access_check') THEN
    ALTER TABLE knowledge.ingestion_runs
      ADD CONSTRAINT ingestion_runs_public_access_check
      CHECK (NOT public_retrieval OR access_class = 'public');
  END IF;
END
$$;

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.extracted_documents (
  extracted_document_id TEXT PRIMARY KEY,
  ingestion_run_id TEXT NOT NULL UNIQUE
    REFERENCES knowledge.ingestion_runs(ingestion_run_id) ON DELETE RESTRICT,
  source_id TEXT NOT NULL REFERENCES knowledge.sources(source_id) ON DELETE RESTRICT,
  version_id TEXT NOT NULL,
  pipeline_version TEXT NOT NULL,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('pdf', 'html')),
  normalized_content_hash_sha256 CHAR(64) NOT NULL
    CHECK (normalized_content_hash_sha256 ~ '^[0-9a-f]{64}$'),
  document_title TEXT,
  extraction_status TEXT NOT NULL
    CHECK (extraction_status IN ('succeeded', 'partially_succeeded')),
  classification TEXT NOT NULL
    CHECK (classification IN ('current', 'historical', 'reference', 'candidate_unverified')),
  access_class TEXT NOT NULL
    CHECK (access_class IN ('public', 'restricted_pii', 'restricted_internal')),
  public_retrieval BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  total_pages INTEGER NOT NULL CHECK (total_pages >= 0),
  extracted_pages INTEGER NOT NULL CHECK (extracted_pages >= 0),
  native_pages INTEGER NOT NULL CHECK (native_pages >= 0),
  ocr_pages INTEGER NOT NULL CHECK (ocr_pages >= 0),
  failed_pages INTEGER NOT NULL CHECK (failed_pages >= 0),
  weak_pages INTEGER NOT NULL CHECK (weak_pages >= 0),
  total_characters BIGINT NOT NULL CHECK (total_characters >= 0),
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  activated_at TIMESTAMPTZ,
  deactivated_at TIMESTAMPTZ,
  FOREIGN KEY (version_id, source_id)
    REFERENCES knowledge.source_versions(version_id, source_id) ON DELETE RESTRICT,
  UNIQUE (extracted_document_id, version_id, source_id),
  CHECK (NOT public_retrieval OR access_class = 'public'),
  CHECK (NOT is_active OR extraction_status = 'succeeded'),
  CHECK (NOT is_active OR failed_pages = 0),
  CHECK (extracted_pages + failed_pages <= total_pages),
  CHECK (native_pages <= extracted_pages),
  CHECK (ocr_pages <= extracted_pages)
);

-- statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS extracted_documents_one_active_per_source
  ON knowledge.extracted_documents (source_id)
  WHERE is_active;

-- statement-breakpoint
CREATE INDEX IF NOT EXISTS extracted_documents_version_pipeline_lookup
  ON knowledge.extracted_documents (version_id, pipeline_version, extraction_status, is_active);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.extracted_pages (
  extracted_page_id TEXT PRIMARY KEY,
  extracted_document_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  page_number INTEGER NOT NULL CHECK (page_number > 0),
  page_label TEXT,
  extraction_method TEXT NOT NULL
    CHECK (extraction_method IN ('native', 'ocr', 'mixed', 'html_dom', 'none')),
  extraction_status TEXT NOT NULL
    CHECK (extraction_status IN ('extracted', 'weak', 'unreadable')),
  native_text TEXT NOT NULL DEFAULT '',
  ocr_text TEXT NOT NULL DEFAULT '',
  normalized_text TEXT NOT NULL DEFAULT '',
  character_count INTEGER NOT NULL CHECK (character_count >= 0),
  word_count INTEGER NOT NULL CHECK (word_count >= 0),
  text_quality_score NUMERIC(5,4) NOT NULL CHECK (text_quality_score >= 0 AND text_quality_score <= 1),
  is_weak BOOLEAN NOT NULL DEFAULT FALSE,
  is_image_only BOOLEAN NOT NULL DEFAULT FALSE,
  access_class TEXT NOT NULL
    CHECK (access_class IN ('public', 'restricted_pii', 'restricted_internal')),
  public_retrieval BOOLEAN NOT NULL DEFAULT FALSE,
  blocks JSONB NOT NULL DEFAULT '[]'::JSONB,
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (extracted_document_id, version_id, source_id)
    REFERENCES knowledge.extracted_documents(extracted_document_id, version_id, source_id) ON DELETE CASCADE,
  UNIQUE (extracted_document_id, page_number),
  CHECK (NOT public_retrieval OR access_class = 'public'),
  CHECK (extraction_status <> 'unreadable' OR normalized_text = '')
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.extracted_headings (
  extracted_heading_id TEXT PRIMARY KEY,
  extracted_document_id TEXT NOT NULL,
  page_number INTEGER NOT NULL,
  heading_index INTEGER NOT NULL CHECK (heading_index >= 0),
  heading_level SMALLINT NOT NULL CHECK (heading_level BETWEEN 1 AND 6),
  heading_text TEXT NOT NULL CHECK (BTRIM(heading_text) <> ''),
  extraction_method TEXT NOT NULL
    CHECK (extraction_method IN ('native_layout', 'html_dom', 'ocr_heuristic')),
  bounding_box JSONB,
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  FOREIGN KEY (extracted_document_id, page_number)
    REFERENCES knowledge.extracted_pages(extracted_document_id, page_number) ON DELETE CASCADE,
  UNIQUE (extracted_document_id, page_number, heading_index)
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.extracted_tables (
  extracted_table_id TEXT PRIMARY KEY,
  extracted_document_id TEXT NOT NULL,
  page_number INTEGER NOT NULL,
  table_index INTEGER NOT NULL CHECK (table_index >= 0),
  extraction_method TEXT NOT NULL
    CHECK (extraction_method IN ('native_layout', 'html_dom', 'ocr_heuristic')),
  row_count INTEGER NOT NULL CHECK (row_count >= 0),
  column_count INTEGER NOT NULL CHECK (column_count >= 0),
  rows_json JSONB NOT NULL DEFAULT '[]'::JSONB,
  markdown_text TEXT NOT NULL DEFAULT '',
  bounding_box JSONB,
  text_quality_score NUMERIC(5,4) NOT NULL CHECK (text_quality_score >= 0 AND text_quality_score <= 1),
  access_class TEXT NOT NULL
    CHECK (access_class IN ('public', 'restricted_pii', 'restricted_internal')),
  public_retrieval BOOLEAN NOT NULL DEFAULT FALSE,
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  FOREIGN KEY (extracted_document_id, page_number)
    REFERENCES knowledge.extracted_pages(extracted_document_id, page_number) ON DELETE CASCADE,
  UNIQUE (extracted_document_id, page_number, table_index),
  CHECK (NOT public_retrieval OR access_class = 'public')
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.extraction_failures (
  extraction_failure_id TEXT PRIMARY KEY,
  ingestion_run_id TEXT NOT NULL REFERENCES knowledge.ingestion_runs(ingestion_run_id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES knowledge.sources(source_id) ON DELETE RESTRICT,
  version_id TEXT NOT NULL REFERENCES knowledge.source_versions(version_id) ON DELETE RESTRICT,
  page_number INTEGER CHECK (page_number IS NULL OR page_number > 0),
  error_code TEXT NOT NULL,
  error_summary TEXT NOT NULL,
  retryable BOOLEAN NOT NULL DEFAULT TRUE,
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.extraction_activation_history (
  activation_id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES knowledge.sources(source_id) ON DELETE RESTRICT,
  previous_extracted_document_id TEXT REFERENCES knowledge.extracted_documents(extracted_document_id) ON DELETE RESTRICT,
  activated_extracted_document_id TEXT NOT NULL REFERENCES knowledge.extracted_documents(extracted_document_id) ON DELETE RESTRICT,
  activated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB
);

-- statement-breakpoint
CREATE OR REPLACE FUNCTION knowledge.enforce_extracted_content_access()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  source_access TEXT;
  source_public BOOLEAN;
  source_classification TEXT;
BEGIN
  SELECT access_class, public_retrieval, classification
    INTO source_access, source_public, source_classification
  FROM knowledge.sources
  WHERE source_id = NEW.source_id;

  IF NEW.access_class IS DISTINCT FROM source_access THEN
    RAISE EXCEPTION 'extracted document access must match its registered source';
  END IF;
  IF NEW.classification IS DISTINCT FROM source_classification THEN
    RAISE EXCEPTION 'extracted document classification must match its registered source';
  END IF;
  IF NEW.public_retrieval AND (source_access <> 'public' OR NOT source_public) THEN
    RAISE EXCEPTION 'public extracted content requires a public-retrieval source';
  END IF;
  RETURN NEW;
END
$$;

-- statement-breakpoint
DROP TRIGGER IF EXISTS extracted_document_access_guard ON knowledge.extracted_documents;

-- statement-breakpoint
CREATE TRIGGER extracted_document_access_guard
BEFORE INSERT OR UPDATE OF source_id, access_class, classification, public_retrieval
ON knowledge.extracted_documents
FOR EACH ROW EXECUTE FUNCTION knowledge.enforce_extracted_content_access();

-- statement-breakpoint
CREATE OR REPLACE FUNCTION knowledge.enforce_extracted_child_access()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  document_access TEXT;
  document_public BOOLEAN;
BEGIN
  SELECT access_class, public_retrieval
    INTO document_access, document_public
  FROM knowledge.extracted_documents
  WHERE extracted_document_id = NEW.extracted_document_id;

  IF NEW.access_class IS DISTINCT FROM document_access THEN
    RAISE EXCEPTION 'extracted child access must match its document';
  END IF;
  IF NEW.public_retrieval AND NOT document_public THEN
    RAISE EXCEPTION 'public extracted child content requires a public extracted document';
  END IF;
  RETURN NEW;
END
$$;

-- statement-breakpoint
DROP TRIGGER IF EXISTS extracted_page_access_guard ON knowledge.extracted_pages;

-- statement-breakpoint
CREATE TRIGGER extracted_page_access_guard
BEFORE INSERT OR UPDATE OF extracted_document_id, access_class, public_retrieval
ON knowledge.extracted_pages
FOR EACH ROW EXECUTE FUNCTION knowledge.enforce_extracted_child_access();

-- statement-breakpoint
CREATE OR REPLACE FUNCTION knowledge.enforce_extracted_table_access()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  document_access TEXT;
  document_public BOOLEAN;
BEGIN
  SELECT access_class, public_retrieval
    INTO document_access, document_public
  FROM knowledge.extracted_documents
  WHERE extracted_document_id = NEW.extracted_document_id;
  IF NEW.access_class IS DISTINCT FROM document_access THEN
    RAISE EXCEPTION 'extracted table access must match its document';
  END IF;
  IF NEW.public_retrieval AND NOT document_public THEN
    RAISE EXCEPTION 'public extracted table requires a public extracted document';
  END IF;
  RETURN NEW;
END
$$;

-- statement-breakpoint
DROP TRIGGER IF EXISTS extracted_table_access_guard ON knowledge.extracted_tables;

-- statement-breakpoint
CREATE TRIGGER extracted_table_access_guard
BEFORE INSERT OR UPDATE OF extracted_document_id, access_class, public_retrieval
ON knowledge.extracted_tables
FOR EACH ROW EXECUTE FUNCTION knowledge.enforce_extracted_table_access();

-- statement-breakpoint
CREATE OR REPLACE FUNCTION knowledge.activate_extracted_document(
  target_extracted_document_id TEXT,
  activation_metadata JSONB DEFAULT '{}'::JSONB
)
RETURNS TABLE (
  previous_extracted_document_id TEXT,
  activated_extracted_document_id TEXT
)
LANGUAGE plpgsql
AS $$
DECLARE
  target_source_id TEXT;
  previous_id TEXT;
  target_status TEXT;
  target_failed_pages INTEGER;
BEGIN
  SELECT source_id, extraction_status, failed_pages
    INTO target_source_id, target_status, target_failed_pages
  FROM knowledge.extracted_documents
  WHERE extracted_document_id = target_extracted_document_id
  FOR UPDATE;

  IF target_source_id IS NULL THEN
    RAISE EXCEPTION 'extracted document not found';
  END IF;
  IF target_status <> 'succeeded' OR target_failed_pages <> 0 THEN
    RAISE EXCEPTION 'only fully successful extracted documents can become active';
  END IF;

  SELECT extracted_document_id INTO previous_id
  FROM knowledge.extracted_documents
  WHERE source_id = target_source_id AND is_active
  FOR UPDATE;

  UPDATE knowledge.extracted_documents
  SET is_active = FALSE, deactivated_at = NOW()
  WHERE source_id = target_source_id
    AND is_active
    AND extracted_document_id <> target_extracted_document_id;

  UPDATE knowledge.extracted_documents
  SET is_active = TRUE, activated_at = COALESCE(activated_at, NOW()), deactivated_at = NULL
  WHERE extracted_document_id = target_extracted_document_id;

  INSERT INTO knowledge.extraction_activation_history (
    activation_id,
    source_id,
    previous_extracted_document_id,
    activated_extracted_document_id,
    metadata
  ) VALUES (
    'activation_' || MD5(target_extracted_document_id || '|' || CLOCK_TIMESTAMP()::TEXT),
    target_source_id,
    CASE WHEN previous_id = target_extracted_document_id THEN NULL ELSE previous_id END,
    target_extracted_document_id,
    activation_metadata
  );

  RETURN QUERY SELECT previous_id, target_extracted_document_id;
END
$$;

-- statement-breakpoint
CREATE OR REPLACE VIEW knowledge.public_extracted_documents
WITH (security_barrier = true)
AS
SELECT
  extracted_document_id,
  source_id,
  version_id,
  pipeline_version,
  source_kind,
  normalized_content_hash_sha256,
  document_title,
  extraction_status,
  classification,
  total_pages,
  extracted_pages,
  native_pages,
  ocr_pages,
  failed_pages,
  weak_pages,
  total_characters,
  activated_at
FROM knowledge.extracted_documents
WHERE is_active
  AND public_retrieval
  AND access_class = 'public'
  AND extraction_status = 'succeeded';

-- statement-breakpoint
CREATE OR REPLACE VIEW knowledge.public_extracted_pages
WITH (security_barrier = true)
AS
SELECT
  ep.extracted_page_id,
  ep.extracted_document_id,
  ep.source_id,
  ep.version_id,
  ep.page_number,
  ep.page_label,
  ep.extraction_method,
  ep.normalized_text,
  ep.character_count,
  ep.word_count,
  ep.text_quality_score,
  ep.blocks
FROM knowledge.extracted_pages ep
JOIN knowledge.extracted_documents ed
  ON ed.extracted_document_id = ep.extracted_document_id
WHERE ed.is_active
  AND ed.public_retrieval
  AND ed.access_class = 'public'
  AND ep.public_retrieval
  AND ep.access_class = 'public'
  AND ep.extraction_status <> 'unreadable';
