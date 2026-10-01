CREATE OR REPLACE FUNCTION knowledge.enforce_active_rag_evidence() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE id TEXT; c RECORD; BEGIN
  id:=CASE WHEN TG_OP='DELETE' THEN OLD.chunk_id ELSE NEW.chunk_id END;
  SELECT * INTO c FROM knowledge.rag_chunks WHERE chunk_id=id;
  IF NOT FOUND OR NOT c.is_active OR NOT c.public_retrieval THEN RETURN NULL; END IF;
  IF NOT EXISTS(SELECT 1 FROM knowledge.rag_chunk_embeddings ce
    JOIN knowledge.rag_embedding_cache ec USING(embedding_cache_id)
    WHERE ce.chunk_id=id AND ec.content_hash_sha256=c.content_hash_sha256
      AND ec.embedding_model=c.embedding_model AND ec.embedding_dimension=c.embedding_dimension)
    OR NOT EXISTS(SELECT 1 FROM knowledge.rag_chunk_provenance p
      WHERE p.chunk_id=id AND p.source_version_id=c.source_version_id
        AND p.extracted_document_id=c.extracted_document_id AND p.page_number BETWEEN c.page_start AND c.page_end)
  THEN RAISE EXCEPTION 'Active RAG evidence requires valid embedding and exact page provenance'; END IF;
  RETURN NULL;
END $$;
-- statement-breakpoint
DROP TRIGGER IF EXISTS rag_active_evidence_guard ON knowledge.rag_chunks;
-- statement-breakpoint
CREATE CONSTRAINT TRIGGER rag_active_evidence_guard AFTER INSERT OR UPDATE ON knowledge.rag_chunks
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION knowledge.enforce_active_rag_evidence();
-- statement-breakpoint
DROP TRIGGER IF EXISTS rag_provenance_delete_guard ON knowledge.rag_chunk_provenance;
-- statement-breakpoint
CREATE CONSTRAINT TRIGGER rag_provenance_delete_guard AFTER DELETE OR UPDATE ON knowledge.rag_chunk_provenance
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION knowledge.enforce_active_rag_evidence();
-- statement-breakpoint
DROP TRIGGER IF EXISTS rag_embedding_delete_guard ON knowledge.rag_chunk_embeddings;
-- statement-breakpoint
CREATE CONSTRAINT TRIGGER rag_embedding_delete_guard AFTER DELETE OR UPDATE ON knowledge.rag_chunk_embeddings
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION knowledge.enforce_active_rag_evidence();
-- statement-breakpoint
CREATE OR REPLACE FUNCTION knowledge.protect_linked_rag_embedding() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM knowledge.rag_chunk_embeddings WHERE embedding_cache_id=OLD.embedding_cache_id)
   AND ROW(NEW.content_hash_sha256,NEW.preprocessing_version,NEW.embedding_model,NEW.embedding_dimension,NEW.embedding::text)
     IS DISTINCT FROM ROW(OLD.content_hash_sha256,OLD.preprocessing_version,OLD.embedding_model,OLD.embedding_dimension,OLD.embedding::text)
 THEN RAISE EXCEPTION 'Linked embedding content/model/dimension is immutable; create a new cache version'; END IF;
 RETURN NEW;
END $$;
-- statement-breakpoint
DROP TRIGGER IF EXISTS rag_linked_embedding_guard ON knowledge.rag_embedding_cache;
-- statement-breakpoint
CREATE TRIGGER rag_linked_embedding_guard BEFORE UPDATE ON knowledge.rag_embedding_cache
FOR EACH ROW EXECUTE FUNCTION knowledge.protect_linked_rag_embedding();
