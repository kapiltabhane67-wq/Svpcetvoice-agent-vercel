ALTER TABLE knowledge.rag_chunks ADD COLUMN IF NOT EXISTS embedding_dimension INTEGER;
-- statement-breakpoint
UPDATE knowledge.rag_chunks rc SET embedding_dimension=COALESCE(
  (SELECT ec.embedding_dimension FROM knowledge.rag_chunk_embeddings ce
    JOIN knowledge.rag_embedding_cache ec USING(embedding_cache_id) WHERE ce.chunk_id=rc.chunk_id),
  (SELECT value::int FROM knowledge.settings WHERE key='embedding_dimension'))
WHERE embedding_dimension IS NULL;
-- statement-breakpoint
ALTER TABLE knowledge.rag_chunks ALTER COLUMN embedding_dimension SET NOT NULL;
-- statement-breakpoint
DO $$ DECLARE constraint_name TEXT; BEGIN
  FOR constraint_name IN SELECT conname FROM pg_constraint
    WHERE conrelid='knowledge.rag_chunks'::regclass AND contype='u'
      AND pg_get_constraintdef(oid) LIKE '%chunking_pipeline_version%'
  LOOP EXECUTE format('ALTER TABLE knowledge.rag_chunks DROP CONSTRAINT %I',constraint_name); END LOOP;
END $$;
-- statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS rag_chunks_no_duplicate_generation ON knowledge.rag_chunks
 (source_version_id,extracted_document_id,chunking_pipeline_version,embedding_model,embedding_dimension,
  content_hash_sha256,page_start,page_end);
-- statement-breakpoint
CREATE OR REPLACE FUNCTION knowledge.enforce_public_rag_chunk() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE s RECORD; d RECORD; BEGIN
  -- Retiring a stale index must remain possible after source/extraction replacement.
  IF TG_OP='UPDATE' AND NOT NEW.is_active AND NOT NEW.public_retrieval THEN RETURN NEW; END IF;
  SELECT * INTO s FROM knowledge.sources WHERE source_id=NEW.source_id;
  SELECT * INTO d FROM knowledge.extracted_documents WHERE extracted_document_id=NEW.extracted_document_id;
  IF s.access_class IS DISTINCT FROM 'public' OR d.access_class IS DISTINCT FROM 'public'
     OR NOT s.active OR NOT s.public_retrieval OR NOT d.public_retrieval
     OR d.extraction_status IS DISTINCT FROM 'succeeded' OR NOT d.is_active
     OR d.failed_pages<>0 OR d.weak_pages<>0 THEN
    RAISE EXCEPTION 'RAG chunks require an approved active fully extracted public source';
  END IF;
  IF d.version_id IS DISTINCT FROM NEW.source_version_id OR d.source_id IS DISTINCT FROM NEW.source_id
     OR s.classification IS DISTINCT FROM NEW.classification THEN
    RAISE EXCEPTION 'RAG source/version/classification mismatch';
  END IF;
  RETURN NEW;
END $$;
-- statement-breakpoint
CREATE OR REPLACE FUNCTION knowledge.enforce_rag_embedding_link() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE c RECORD; e RECORD; BEGIN
  SELECT * INTO c FROM knowledge.rag_chunks WHERE chunk_id=NEW.chunk_id;
  SELECT * INTO e FROM knowledge.rag_embedding_cache WHERE embedding_cache_id=NEW.embedding_cache_id;
  IF c.content_hash_sha256 IS DISTINCT FROM NEW.content_hash_sha256
     OR c.content_hash_sha256 IS DISTINCT FROM e.content_hash_sha256
     OR c.embedding_model IS DISTINCT FROM e.embedding_model
     OR c.embedding_dimension IS DISTINCT FROM e.embedding_dimension THEN
    RAISE EXCEPTION 'embedding cache must match exact chunk content/model/dimension';
  END IF;
  RETURN NEW;
END $$;
-- statement-breakpoint
DROP TRIGGER IF EXISTS rag_embedding_link_guard ON knowledge.rag_chunk_embeddings;
-- statement-breakpoint
CREATE TRIGGER rag_embedding_link_guard BEFORE INSERT OR UPDATE ON knowledge.rag_chunk_embeddings
FOR EACH ROW EXECUTE FUNCTION knowledge.enforce_rag_embedding_link();
-- statement-breakpoint
CREATE OR REPLACE FUNCTION knowledge.enforce_rag_provenance() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE c RECORD; p RECORD; t RECORD; BEGIN
  SELECT * INTO c FROM knowledge.rag_chunks WHERE chunk_id=NEW.chunk_id;
  SELECT * INTO p FROM knowledge.extracted_pages WHERE extracted_page_id=NEW.extracted_page_id;
  IF p.source_id IS DISTINCT FROM c.source_id OR p.version_id IS DISTINCT FROM c.source_version_id
     OR p.extracted_document_id IS DISTINCT FROM c.extracted_document_id
     OR NEW.source_id IS DISTINCT FROM p.source_id OR NEW.source_version_id IS DISTINCT FROM p.version_id
     OR NEW.extracted_document_id IS DISTINCT FROM p.extracted_document_id
     OR NEW.page_number IS DISTINCT FROM p.page_number OR p.access_class IS DISTINCT FROM 'public' THEN
    RAISE EXCEPTION 'RAG provenance must match the exact public source/version/page';
  END IF;
  IF NEW.extracted_table_id IS NOT NULL THEN
    SELECT * INTO t FROM knowledge.extracted_tables WHERE extracted_table_id=NEW.extracted_table_id;
    IF t.extracted_document_id IS DISTINCT FROM p.extracted_document_id OR t.page_number IS DISTINCT FROM p.page_number THEN
      RAISE EXCEPTION 'RAG table must belong to the evidence page';
    END IF;
  END IF;
  RETURN NEW;
END $$;
-- statement-breakpoint
DROP TRIGGER IF EXISTS rag_provenance_guard ON knowledge.rag_chunk_provenance;
-- statement-breakpoint
CREATE TRIGGER rag_provenance_guard BEFORE INSERT OR UPDATE ON knowledge.rag_chunk_provenance
FOR EACH ROW EXECUTE FUNCTION knowledge.enforce_rag_provenance();
-- statement-breakpoint
CREATE OR REPLACE FUNCTION knowledge.activate_rag_source_index(target_index_run_id TEXT,target_source_id TEXT)
RETURNS INTEGER LANGUAGE plpgsql AS $$
DECLARE n INTEGER; bad INTEGER; BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(target_source_id));
  SELECT COUNT(*),COUNT(*) FILTER(WHERE c.embedding_status<>'ready' OR ce.chunk_id IS NULL
    OR NOT d.is_active OR d.extraction_status<>'succeeded') INTO n,bad
  FROM knowledge.rag_chunks c JOIN knowledge.extracted_documents d USING(extracted_document_id)
  LEFT JOIN knowledge.rag_chunk_embeddings ce USING(chunk_id)
  WHERE c.index_run_id=target_index_run_id AND c.source_id=target_source_id;
  IF n=0 OR bad<>0 THEN RAISE EXCEPTION 'Only a fully ready source index may activate'; END IF;
  IF EXISTS(SELECT 1 FROM knowledge.rag_chunks c JOIN knowledge.rag_index_runs r USING(index_run_id)
    WHERE c.source_id=target_source_id AND c.is_active AND r.started_at>
      (SELECT started_at FROM knowledge.rag_index_runs WHERE index_run_id=target_index_run_id)) THEN
    RAISE EXCEPTION 'A newer source index is already active';
  END IF;
  UPDATE knowledge.rag_chunks SET is_active=FALSE,public_retrieval=FALSE,deactivated_at=NOW()
    WHERE source_id=target_source_id AND is_active AND index_run_id<>target_index_run_id;
  UPDATE knowledge.rag_chunks SET is_active=TRUE,public_retrieval=TRUE,deactivated_at=NULL
    WHERE source_id=target_source_id AND index_run_id=target_index_run_id;
  INSERT INTO knowledge.settings(key,value) VALUES('rag_generation','1')
    ON CONFLICT(key) DO UPDATE SET value=(knowledge.settings.value::bigint+1)::text,updated_at=NOW();
  RETURN n;
END $$;
-- statement-breakpoint
CREATE OR REPLACE VIEW knowledge.public_rag_chunks WITH(security_barrier=true) AS
SELECT rc.chunk_id,rc.source_id,rc.source_version_id,rc.extracted_document_id,rc.page_start,rc.page_end,
 rc.heading_hierarchy,rc.section_label,rc.topic_keys,rc.programme_ids,rc.branch_ids,rc.route_ids,rc.applies_to,
 rc.academic_year,rc.classification,rc.chunk_kind,rc.chunk_text,rc.normalized_text,rc.content_hash_sha256,
 rc.exact_tokens,rc.lexical_document,rc.chunking_pipeline_version,rc.embedding_model,rc.embedding_version,
 rc.embedding_generated_at,rc.table_provenance,s.title AS source_title,sv.final_url AS source_url
FROM knowledge.rag_chunks rc JOIN knowledge.sources s USING(source_id)
JOIN knowledge.source_versions sv ON sv.version_id=rc.source_version_id
JOIN knowledge.extracted_documents ed ON ed.extracted_document_id=rc.extracted_document_id
WHERE rc.is_active AND rc.public_retrieval AND rc.access_class='public' AND rc.embedding_status='ready'
 AND s.active AND s.public_retrieval AND s.access_class='public'
 AND ed.access_class='public' AND ed.extraction_status='succeeded';
