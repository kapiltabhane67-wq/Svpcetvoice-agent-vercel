import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { getKnowledgeDatabase } from '../db/knowledge.js';

dotenv.config({path:path.join(path.dirname(fileURLToPath(import.meta.url)),'..','.env')});
const database=getKnowledgeDatabase();
// One PostgreSQL statement and subtransaction: even successful activation is
// rolled back. No operational data, persistent test sources, or cleanup deletes.
const checks=[
  'duplicate_generation_rejected','restricted_source_rejected','wrong_page_rejected',
  'wrong_embedding_hash_rejected','wrong_embedding_dimension_rejected',
  'incomplete_replacement_preserves_active_index','ready_replacement_activates_atomically',
  'superseded_extraction_snapshot_remains_readable','all_probe_changes_rolled_back'
];
await database.query(`DO $probe$
DECLARE original knowledge.rag_chunks%ROWTYPE; original_count INTEGER; caught BOOLEAN; cols TEXT;
  staged knowledge.rag_chunks%ROWTYPE; cache_id TEXT; old_generation TEXT;
BEGIN
 BEGIN
  SELECT * INTO STRICT original FROM knowledge.rag_chunks
    WHERE is_active AND source_id='svpcet-admission-activity-schedule-2026-08-21' LIMIT 1;
  SELECT COUNT(*) INTO original_count FROM knowledge.rag_chunks WHERE source_id=original.source_id AND is_active;
  SELECT string_agg(quote_ident(column_name),',' ORDER BY ordinal_position) INTO cols
    FROM information_schema.columns WHERE table_schema='knowledge' AND table_name='rag_chunks'
      AND is_generated='NEVER';
  staged:=original; staged.chunk_id:='__stage7_probe_chunk';
  caught:=FALSE;
  BEGIN
    EXECUTE format('INSERT INTO knowledge.rag_chunks(%s) SELECT %s FROM jsonb_populate_record(NULL::knowledge.rag_chunks,$1)',cols,cols)
      USING to_jsonb(staged);
  EXCEPTION WHEN unique_violation THEN caught:=TRUE; END;
  IF NOT caught THEN RAISE EXCEPTION 'duplicate generation accepted'; END IF;

  caught:=FALSE;
  BEGIN
    UPDATE knowledge.rag_chunks SET source_id=(SELECT source_id FROM knowledge.sources WHERE access_class='restricted_pii' LIMIT 1)
      WHERE chunk_id=original.chunk_id;
  EXCEPTION WHEN raise_exception THEN caught:=SQLERRM LIKE '%public source%'; END;
  IF NOT caught THEN RAISE EXCEPTION 'restricted evidence accepted'; END IF;

  caught:=FALSE;
  BEGIN
    UPDATE knowledge.rag_chunk_provenance SET page_number=page_number+1000 WHERE chunk_id=original.chunk_id;
  EXCEPTION WHEN raise_exception THEN caught:=SQLERRM LIKE '%exact public source/version/page%'; END;
  IF NOT caught THEN RAISE EXCEPTION 'wrong page accepted'; END IF;

  caught:=FALSE;
  BEGIN
    UPDATE knowledge.rag_chunk_embeddings SET content_hash_sha256=repeat('0',64) WHERE chunk_id=original.chunk_id;
  EXCEPTION WHEN raise_exception THEN caught:=SQLERRM LIKE '%exact chunk content/model/dimension%'; END;
  IF NOT caught THEN RAISE EXCEPTION 'wrong hash accepted'; END IF;

  caught:=FALSE;
  BEGIN
    UPDATE knowledge.rag_embedding_cache SET embedding_dimension=embedding_dimension+1
      WHERE embedding_cache_id=(SELECT embedding_cache_id FROM knowledge.rag_chunk_embeddings WHERE chunk_id=original.chunk_id);
  EXCEPTION WHEN check_violation THEN caught:=TRUE;
    WHEN raise_exception THEN caught:=SQLERRM LIKE '%immutable%'; END;
  IF NOT caught THEN RAISE EXCEPTION 'wrong vector dimension accepted'; END IF;

  INSERT INTO knowledge.rag_index_runs(index_run_id,pipeline_version,preprocessing_version,embedding_model,embedding_dimension)
    VALUES('__stage7_probe_run','probe','probe',original.embedding_model,original.embedding_dimension);
  staged.index_run_id:='__stage7_probe_run'; staged.chunking_pipeline_version:='__stage7_probe_pipeline';
  staged.is_active:=FALSE; staged.public_retrieval:=FALSE; staged.embedding_status:='failed';
  EXECUTE format('INSERT INTO knowledge.rag_chunks(%s) SELECT %s FROM jsonb_populate_record(NULL::knowledge.rag_chunks,$1)',cols,cols)
    USING to_jsonb(staged);
  caught:=FALSE;
  BEGIN
    PERFORM knowledge.activate_rag_source_index('__stage7_probe_run',original.source_id);
  EXCEPTION WHEN raise_exception THEN caught:=SQLERRM LIKE '%fully ready source index%'; END;
  IF NOT caught OR (SELECT COUNT(*) FROM knowledge.rag_chunks WHERE source_id=original.source_id AND is_active)<>original_count
    THEN RAISE EXCEPTION 'failed replacement changed active index'; END IF;

  SELECT embedding_cache_id INTO cache_id FROM knowledge.rag_chunk_embeddings WHERE chunk_id=original.chunk_id;
  INSERT INTO knowledge.rag_chunk_embeddings(chunk_id,embedding_cache_id,content_hash_sha256)
    VALUES(staged.chunk_id,cache_id,staged.content_hash_sha256);
  INSERT INTO knowledge.rag_chunk_provenance(chunk_provenance_id,chunk_id,source_id,source_version_id,
    extracted_document_id,extracted_page_id,page_number,extracted_table_id,discovery_relationships,locator)
    SELECT '__stage7_probe_provenance',staged.chunk_id,source_id,source_version_id,
      extracted_document_id,extracted_page_id,page_number,extracted_table_id,discovery_relationships,locator
    FROM knowledge.rag_chunk_provenance WHERE chunk_id=original.chunk_id LIMIT 1;
  UPDATE knowledge.rag_chunks SET embedding_status='ready' WHERE chunk_id=staged.chunk_id;
  PERFORM knowledge.activate_rag_source_index('__stage7_probe_run',original.source_id);
  SET CONSTRAINTS ALL IMMEDIATE;
  IF (SELECT COUNT(*) FROM knowledge.rag_chunks WHERE source_id=original.source_id AND is_active)<>1
     OR NOT (SELECT is_active FROM knowledge.rag_chunks WHERE chunk_id=staged.chunk_id)
    THEN RAISE EXCEPTION 'atomic replacement failed'; END IF;

  UPDATE knowledge.extracted_documents SET is_active=FALSE WHERE extracted_document_id=staged.extracted_document_id;
  IF NOT EXISTS(SELECT 1 FROM knowledge.public_rag_chunks WHERE chunk_id=staged.chunk_id)
    THEN RAISE EXCEPTION 'last good snapshot disappeared before replacement ready'; END IF;
  RAISE EXCEPTION USING ERRCODE='Z0001',MESSAGE='intentional rollback of successful validation';
 EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
 END;
 IF EXISTS(SELECT 1 FROM knowledge.rag_index_runs WHERE index_run_id='__stage7_probe_run')
   OR EXISTS(SELECT 1 FROM knowledge.rag_chunks WHERE chunk_id='__stage7_probe_chunk')
   THEN RAISE EXCEPTION 'probe rollback failed'; END IF;
END $probe$`);
console.log(JSON.stringify({ok:true,checks,transaction:'all test mutations rolled back'},null,2));
