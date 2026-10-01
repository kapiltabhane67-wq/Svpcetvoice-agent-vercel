ALTER TABLE knowledge.extracted_pages
  DROP CONSTRAINT IF EXISTS extracted_pages_extraction_status_check;

-- statement-breakpoint
ALTER TABLE knowledge.extracted_pages
  ADD CONSTRAINT extracted_pages_extraction_status_check
  CHECK (extraction_status IN ('extracted', 'weak', 'unreadable', 'blank'));

-- statement-breakpoint
ALTER TABLE knowledge.extracted_pages
  DROP CONSTRAINT IF EXISTS extracted_pages_check1;

-- statement-breakpoint
ALTER TABLE knowledge.extracted_pages
  ADD CONSTRAINT extracted_pages_empty_content_check
  CHECK (extraction_status NOT IN ('unreadable', 'blank') OR normalized_text = '');

-- statement-breakpoint
ALTER TABLE knowledge.extracted_documents
  ADD COLUMN IF NOT EXISTS blank_pages INTEGER NOT NULL DEFAULT 0 CHECK (blank_pages >= 0);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.rag_index_runs (
  index_run_id TEXT PRIMARY KEY,
  pipeline_version TEXT NOT NULL,
  preprocessing_version TEXT NOT NULL,
  embedding_model TEXT NOT NULL,
  embedding_dimension INTEGER NOT NULL CHECK (embedding_dimension BETWEEN 128 AND 3072),
  status TEXT NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'succeeded', 'partially_succeeded', 'failed')),
  source_count INTEGER NOT NULL DEFAULT 0 CHECK (source_count >= 0),
  chunk_count INTEGER NOT NULL DEFAULT 0 CHECK (chunk_count >= 0),
  embedded_count INTEGER NOT NULL DEFAULT 0 CHECK (embedded_count >= 0),
  reused_embedding_count INTEGER NOT NULL DEFAULT 0 CHECK (reused_embedding_count >= 0),
  failed_embedding_count INTEGER NOT NULL DEFAULT 0 CHECK (failed_embedding_count >= 0),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  CHECK (completed_at IS NULL OR completed_at >= started_at)
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.rag_chunks (
  chunk_id TEXT PRIMARY KEY,
  index_run_id TEXT NOT NULL REFERENCES knowledge.rag_index_runs(index_run_id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES knowledge.sources(source_id) ON DELETE RESTRICT,
  source_version_id TEXT NOT NULL,
  extracted_document_id TEXT NOT NULL,
  page_start INTEGER NOT NULL CHECK (page_start > 0),
  page_end INTEGER NOT NULL CHECK (page_end >= page_start),
  heading_hierarchy JSONB NOT NULL DEFAULT '[]'::JSONB,
  section_label TEXT,
  topic_keys TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  programme_ids TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  branch_ids TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  route_ids TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  applies_to JSONB NOT NULL DEFAULT '[]'::JSONB,
  academic_year TEXT,
  classification TEXT NOT NULL
    CHECK (classification IN ('current', 'historical', 'reference', 'candidate_unverified')),
  access_class TEXT NOT NULL CHECK (access_class = 'public'),
  public_retrieval BOOLEAN NOT NULL DEFAULT FALSE,
  chunk_kind TEXT NOT NULL CHECK (chunk_kind IN ('paragraph', 'list', 'table', 'section')),
  chunk_text TEXT NOT NULL CHECK (BTRIM(chunk_text) <> ''),
  normalized_text TEXT NOT NULL CHECK (BTRIM(normalized_text) <> ''),
  content_hash_sha256 CHAR(64) NOT NULL CHECK (content_hash_sha256 ~ '^[0-9a-f]{64}$'),
  exact_tokens TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  lexical_document TSVECTOR GENERATED ALWAYS AS
    (to_tsvector('english', COALESCE(section_label, '') || ' ' || normalized_text)) STORED,
  chunking_pipeline_version TEXT NOT NULL,
  embedding_model TEXT NOT NULL,
  embedding_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (embedding_status IN ('pending', 'ready', 'failed')),
  embedding_version TEXT,
  embedding_generated_at TIMESTAMPTZ,
  table_provenance JSONB,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deactivated_at TIMESTAMPTZ,
  FOREIGN KEY (source_version_id, source_id)
    REFERENCES knowledge.source_versions(version_id, source_id) ON DELETE RESTRICT,
  FOREIGN KEY (extracted_document_id, source_version_id, source_id)
    REFERENCES knowledge.extracted_documents(extracted_document_id, version_id, source_id) ON DELETE RESTRICT,
  UNIQUE (source_version_id, extracted_document_id, chunking_pipeline_version,
          content_hash_sha256, page_start, page_end, chunk_kind),
  CHECK (NOT public_retrieval OR (access_class = 'public' AND is_active AND embedding_status = 'ready'))
);

-- statement-breakpoint
CREATE INDEX IF NOT EXISTS rag_chunks_lexical_gin
  ON knowledge.rag_chunks USING GIN (lexical_document);

-- statement-breakpoint
CREATE INDEX IF NOT EXISTS rag_chunks_exact_tokens_gin
  ON knowledge.rag_chunks USING GIN (exact_tokens);

-- statement-breakpoint
CREATE INDEX IF NOT EXISTS rag_chunks_metadata_lookup
  ON knowledge.rag_chunks (academic_year, classification, is_active, public_retrieval);

-- statement-breakpoint
CREATE INDEX IF NOT EXISTS rag_chunks_programmes_gin ON knowledge.rag_chunks USING GIN (programme_ids);

-- statement-breakpoint
CREATE INDEX IF NOT EXISTS rag_chunks_branches_gin ON knowledge.rag_chunks USING GIN (branch_ids);

-- statement-breakpoint
CREATE INDEX IF NOT EXISTS rag_chunks_routes_gin ON knowledge.rag_chunks USING GIN (route_ids);

-- statement-breakpoint
CREATE INDEX IF NOT EXISTS rag_chunks_topics_gin ON knowledge.rag_chunks USING GIN (topic_keys);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.rag_chunk_provenance (
  chunk_provenance_id TEXT PRIMARY KEY,
  chunk_id TEXT NOT NULL REFERENCES knowledge.rag_chunks(chunk_id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES knowledge.sources(source_id) ON DELETE RESTRICT,
  source_version_id TEXT NOT NULL REFERENCES knowledge.source_versions(version_id) ON DELETE RESTRICT,
  extracted_document_id TEXT NOT NULL REFERENCES knowledge.extracted_documents(extracted_document_id) ON DELETE RESTRICT,
  extracted_page_id TEXT NOT NULL REFERENCES knowledge.extracted_pages(extracted_page_id) ON DELETE RESTRICT,
  page_number INTEGER NOT NULL CHECK (page_number > 0),
  extracted_table_id TEXT REFERENCES knowledge.extracted_tables(extracted_table_id) ON DELETE RESTRICT,
  discovery_relationships JSONB NOT NULL DEFAULT '[]'::JSONB,
  locator JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS rag_chunk_provenance_unique_locator
  ON knowledge.rag_chunk_provenance
  (chunk_id, extracted_page_id, COALESCE(extracted_table_id, ''));

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.rag_embedding_cache (
  embedding_cache_id TEXT PRIMARY KEY,
  content_hash_sha256 CHAR(64) NOT NULL CHECK (content_hash_sha256 ~ '^[0-9a-f]{64}$'),
  preprocessing_version TEXT NOT NULL,
  embedding_model TEXT NOT NULL,
  embedding_dimension INTEGER NOT NULL CHECK (embedding_dimension BETWEEN 128 AND 3072),
  embedding VECTOR NOT NULL,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  UNIQUE (content_hash_sha256, preprocessing_version, embedding_model, embedding_dimension),
  CHECK (vector_dims(embedding) = embedding_dimension)
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.rag_chunk_embeddings (
  chunk_id TEXT PRIMARY KEY REFERENCES knowledge.rag_chunks(chunk_id) ON DELETE CASCADE,
  embedding_cache_id TEXT NOT NULL REFERENCES knowledge.rag_embedding_cache(embedding_cache_id) ON DELETE RESTRICT,
  content_hash_sha256 CHAR(64) NOT NULL CHECK (content_hash_sha256 ~ '^[0-9a-f]{64}$'),
  linked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.rag_embedding_failures (
  failure_id TEXT PRIMARY KEY,
  index_run_id TEXT NOT NULL REFERENCES knowledge.rag_index_runs(index_run_id) ON DELETE CASCADE,
  chunk_id TEXT NOT NULL REFERENCES knowledge.rag_chunks(chunk_id) ON DELETE CASCADE,
  error_code TEXT NOT NULL,
  error_summary TEXT NOT NULL,
  retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  retryable BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB
);

-- statement-breakpoint
CREATE OR REPLACE FUNCTION knowledge.enforce_public_rag_chunk()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  source_row RECORD;
  document_row RECORD;
BEGIN
  SELECT access_class, public_retrieval, classification INTO source_row
  FROM knowledge.sources WHERE source_id = NEW.source_id;
  SELECT access_class, public_retrieval, extraction_status, is_active, version_id, source_id INTO document_row
  FROM knowledge.extracted_documents WHERE extracted_document_id = NEW.extracted_document_id;
  IF source_row.access_class <> 'public' OR document_row.access_class <> 'public' THEN
    RAISE EXCEPTION 'restricted source content cannot enter the public RAG index';
  END IF;
  IF NOT source_row.public_retrieval OR NOT document_row.public_retrieval
     OR document_row.extraction_status <> 'succeeded' OR NOT document_row.is_active THEN
    RAISE EXCEPTION 'RAG chunks require an active successful public-retrieval extraction';
  END IF;
  IF document_row.version_id IS DISTINCT FROM NEW.source_version_id
     OR document_row.source_id IS DISTINCT FROM NEW.source_id THEN
    RAISE EXCEPTION 'RAG chunk source/version/document provenance mismatch';
  END IF;
  IF NEW.classification IS DISTINCT FROM source_row.classification THEN
    RAISE EXCEPTION 'RAG chunk classification must match registered source';
  END IF;
  RETURN NEW;
END
$$;

-- statement-breakpoint
DROP TRIGGER IF EXISTS rag_chunk_public_guard ON knowledge.rag_chunks;

-- statement-breakpoint
CREATE TRIGGER rag_chunk_public_guard
BEFORE INSERT OR UPDATE OF source_id, source_version_id, extracted_document_id,
  classification, access_class, public_retrieval
ON knowledge.rag_chunks
FOR EACH ROW EXECUTE FUNCTION knowledge.enforce_public_rag_chunk();

-- statement-breakpoint
CREATE OR REPLACE FUNCTION knowledge.activate_rag_source_index(
  target_index_run_id TEXT,
  target_source_id TEXT
)
RETURNS INTEGER
LANGUAGE plpgsql
AS $$
DECLARE
  ready_count INTEGER;
  failed_count INTEGER;
BEGIN
  SELECT COUNT(*) FILTER (WHERE embedding_status = 'ready'),
         COUNT(*) FILTER (WHERE embedding_status <> 'ready')
    INTO ready_count, failed_count
  FROM knowledge.rag_chunks
  WHERE index_run_id = target_index_run_id AND source_id = target_source_id;
  IF ready_count = 0 OR failed_count <> 0 THEN
    RAISE EXCEPTION 'source index cannot activate until every staged chunk has a valid embedding';
  END IF;
  UPDATE knowledge.rag_chunks
  SET is_active = FALSE, public_retrieval = FALSE, deactivated_at = NOW()
  WHERE source_id = target_source_id AND is_active AND index_run_id <> target_index_run_id;
  UPDATE knowledge.rag_chunks
  SET is_active = TRUE, public_retrieval = TRUE, deactivated_at = NULL
  WHERE source_id = target_source_id AND index_run_id = target_index_run_id
    AND embedding_status = 'ready';
  RETURN ready_count;
END
$$;

-- statement-breakpoint
CREATE OR REPLACE VIEW knowledge.public_rag_chunks
WITH (security_barrier = true)
AS
SELECT rc.chunk_id, rc.source_id, rc.source_version_id, rc.extracted_document_id,
       rc.page_start, rc.page_end, rc.heading_hierarchy, rc.section_label,
       rc.topic_keys, rc.programme_ids, rc.branch_ids, rc.route_ids, rc.applies_to,
       rc.academic_year, rc.classification, rc.chunk_kind, rc.chunk_text,
       rc.normalized_text, rc.content_hash_sha256, rc.exact_tokens,
       rc.lexical_document, rc.chunking_pipeline_version, rc.embedding_model,
       rc.embedding_version, rc.embedding_generated_at, rc.table_provenance,
       s.title AS source_title, sv.final_url AS source_url
FROM knowledge.rag_chunks rc
JOIN knowledge.sources s ON s.source_id = rc.source_id
JOIN knowledge.source_versions sv ON sv.version_id = rc.source_version_id
WHERE rc.is_active AND rc.public_retrieval AND rc.access_class = 'public'
  AND rc.embedding_status = 'ready';
