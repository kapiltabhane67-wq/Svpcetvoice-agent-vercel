import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { getKnowledgeDatabase } from '../db/knowledge.js';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(scriptDirectory, '..', '.env') });
const rowsFrom = (result) => Array.isArray(result) ? result : (result?.rows || []);
const firstRow = (result) => rowsFrom(result)[0] || {};

async function validateAtomicRollback(database) {
  await database.query(`
    DO $$
    DECLARE
      suffix TEXT := MD5(CLOCK_TIMESTAMP()::TEXT || RANDOM()::TEXT);
      test_source TEXT := 'stage5_validation_source_' || suffix;
      test_version TEXT := 'stage5_validation_version_' || suffix;
      old_run TEXT := 'stage5_validation_old_run_' || suffix;
      new_run TEXT := 'stage5_validation_new_run_' || suffix;
      old_document TEXT := 'stage5_validation_old_document_' || suffix;
      new_document TEXT := 'stage5_validation_new_document_' || suffix;
      content_hash TEXT := REPEAT('a', 64);
      active_document TEXT;
      active_version TEXT;
      activation_rejected BOOLEAN := FALSE;
    BEGIN
      INSERT INTO knowledge.sources (
        source_id, canonical_uri, title, source_type, authority_group,
        access_class, public_retrieval, classification
      ) VALUES (
        test_source, 'https://www.stvincentngp.edu.in/__stage5_validation__/' || suffix,
        'Stage 5 rollback validation', 'official_html', 'svpcet_official',
        'public', FALSE, 'candidate_unverified'
      );
      INSERT INTO knowledge.content_objects (content_hash_sha256, mime_type, byte_length)
      VALUES (content_hash, 'text/html', 100)
      ON CONFLICT (content_hash_sha256) DO NOTHING;
      INSERT INTO knowledge.source_versions (
        version_id, source_id, version_key, content_hash_sha256, status,
        mime_type, is_active, activated_at
      ) VALUES (
        test_version, test_source, suffix, content_hash, 'candidate_unverified',
        'text/html', TRUE, NOW()
      );
      INSERT INTO knowledge.ingestion_runs (
        ingestion_run_id, source_id, version_id, status, pipeline_version,
        source_kind, total_pages, extracted_pages, native_pages, total_characters
      ) VALUES
        (old_run, test_source, test_version, 'succeeded', 'stage5-validation', 'html', 1, 1, 1, 100),
        (new_run, test_source, test_version, 'partially_succeeded', 'stage5-validation', 'html', 1, 1, 1, 20);
      INSERT INTO knowledge.extracted_documents (
        extracted_document_id, ingestion_run_id, source_id, version_id,
        pipeline_version, source_kind, normalized_content_hash_sha256,
        extraction_status, classification, access_class, is_active,
        total_pages, extracted_pages, native_pages, ocr_pages, failed_pages,
        weak_pages, total_characters
      ) VALUES
        (old_document, old_run, test_source, test_version, 'stage5-validation', 'html',
         REPEAT('b',64), 'succeeded', 'candidate_unverified', 'public', TRUE,
         1,1,1,0,0,0,100),
        (new_document, new_run, test_source, test_version, 'stage5-validation', 'html',
         REPEAT('c',64), 'partially_succeeded', 'candidate_unverified', 'public', FALSE,
         1,1,1,0,0,1,20);

      BEGIN
        PERFORM knowledge.activate_extracted_document(new_document, '{}'::JSONB);
      EXCEPTION WHEN OTHERS THEN
        activation_rejected := TRUE;
      END;
      IF NOT activation_rejected THEN
        RAISE EXCEPTION 'partial replacement activation was not rejected';
      END IF;

      SELECT extracted_document_id INTO active_document
      FROM knowledge.extracted_documents WHERE source_id = test_source AND is_active;
      SELECT version_id INTO active_version
      FROM knowledge.source_versions WHERE source_id = test_source AND is_active;
      IF active_document IS DISTINCT FROM old_document OR active_version IS DISTINCT FROM test_version THEN
        RAISE EXCEPTION 'failed replacement altered active content';
      END IF;

      DELETE FROM knowledge.extracted_documents WHERE source_id = test_source;
      DELETE FROM knowledge.ingestion_runs WHERE source_id = test_source;
      DELETE FROM knowledge.source_versions WHERE source_id = test_source;
      DELETE FROM knowledge.sources WHERE source_id = test_source;
      DELETE FROM knowledge.content_objects
      WHERE content_hash_sha256 = content_hash
        AND NOT EXISTS (
          SELECT 1 FROM knowledge.source_versions WHERE content_hash_sha256 = content_hash
        );
    END
    $$
  `);
}

export async function validateIngestionDatabase({ database = getKnowledgeDatabase() } = {}) {
  await validateAtomicRollback(database);
  const summary = firstRow(await database.query(`
    SELECT
      COUNT(*)::INT AS extracted_documents,
      COUNT(*) FILTER (WHERE is_active)::INT AS active_documents,
      COUNT(*) FILTER (WHERE source_kind = 'pdf')::INT AS pdf_documents,
      COUNT(*) FILTER (WHERE source_kind = 'html')::INT AS html_documents,
      COALESCE(SUM(total_pages), 0)::INT AS total_pages,
      COALESCE(SUM(extracted_pages), 0)::INT AS extracted_pages,
      COALESCE(SUM(native_pages), 0)::INT AS native_pages,
      COALESCE(SUM(ocr_pages), 0)::INT AS ocr_pages,
      COALESCE(SUM(failed_pages), 0)::INT AS failed_pages,
      COALESCE(SUM(weak_pages), 0)::INT AS weak_pages,
      COALESCE(SUM(total_characters), 0)::BIGINT AS total_characters
    FROM knowledge.extracted_documents
  `));
  const metadata = firstRow(await database.query(`
    SELECT
      (SELECT COUNT(*)::INT FROM knowledge.extracted_pages) AS pages,
      (SELECT COUNT(*)::INT FROM knowledge.extracted_headings) AS headings,
      (SELECT COUNT(*)::INT FROM knowledge.extracted_tables) AS tables,
      (SELECT COUNT(*)::INT FROM knowledge.extraction_failures) AS recorded_failures,
      (SELECT COUNT(*)::INT FROM knowledge.extracted_documents WHERE access_class <> 'public' AND public_retrieval) AS restricted_public_leaks,
      (SELECT COUNT(*)::INT FROM knowledge.public_extracted_documents) AS publicly_queryable_documents,
      (SELECT COUNT(*)::INT
       FROM knowledge.extracted_documents ed
       JOIN knowledge.source_versions sv ON sv.source_id = ed.source_id AND sv.is_active
       WHERE ed.is_active AND ed.version_id <> sv.version_id) AS active_version_mismatches
  `));
  const byClassification = rowsFrom(await database.query(`
    SELECT classification, access_class, COUNT(*)::INT AS documents
    FROM knowledge.extracted_documents
    GROUP BY classification, access_class
    ORDER BY classification, access_class
  `));

  const ok = summary.pdf_documents > 0
    && summary.html_documents > 0
    && metadata.restricted_public_leaks === 0
    && metadata.active_version_mismatches === 0;
  return {
    ok,
    atomicFailedReplacementRollback: true,
    summary,
    metadata,
    byClassification
  };
}

async function main() {
  const result = await validateIngestionDatabase();
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Ingestion database validation failed: ${error.message}`);
    process.exitCode = 1;
  });
}
