const rows = (result) => Array.isArray(result) ? result : (result?.rows || []);

export async function validateRagIndex(database) {
  const [countsResult, violationsResult, byTopicResult, bySourceResult, configResult, intakeResult] = await Promise.all([
    database.query(`SELECT COUNT(*)::int AS chunks,
      COUNT(DISTINCT source_id)::int AS sources,
      COUNT(DISTINCT source_id) FILTER(WHERE is_active)::int AS active_sources,
      COUNT(*) FILTER(WHERE is_active)::int AS active_chunks,
      COUNT(*) FILTER(WHERE is_active AND embedding_status='ready')::int AS ready_chunks,
      COUNT(DISTINCT content_hash_sha256)::int AS unique_content_hashes,
      (SELECT COUNT(*)::int FROM knowledge.rag_embedding_cache) AS embeddings,
      (SELECT COUNT(DISTINCT ce.embedding_cache_id)::int FROM knowledge.rag_chunk_embeddings ce
        JOIN knowledge.rag_chunks c USING(chunk_id) WHERE c.is_active) AS active_embeddings,
      (SELECT COUNT(*)::int FROM knowledge.rag_chunk_provenance) AS provenance_links
      FROM knowledge.rag_chunks`),
    database.query(`SELECT
      COUNT(*) FILTER(WHERE rc.access_class<>'public')::int AS restricted_chunks,
      COUNT(*) FILTER(WHERE rc.public_retrieval AND NOT rc.is_active)::int AS inactive_public_chunks,
      COUNT(*) FILTER(WHERE rc.embedding_status='ready' AND rce.chunk_id IS NULL)::int AS orphan_ready_chunks,
      COUNT(*) FILTER(WHERE rc.is_active AND NOT EXISTS(SELECT 1 FROM knowledge.rag_chunk_provenance p
        WHERE p.chunk_id=rc.chunk_id AND p.page_number BETWEEN rc.page_start AND rc.page_end))::int AS missing_page_provenance,
      COUNT(*) FILTER(WHERE rc.source_version_id<>ed.version_id OR rc.source_id<>ed.source_id)::int AS provenance_mismatches,
      COUNT(*) FILTER(WHERE s.access_class<>'public' OR ed.access_class<>'public')::int AS restricted_source_leaks,
      COUNT(*) FILTER(WHERE ec.embedding_cache_id IS NOT NULL AND (ec.content_hash_sha256<>rc.content_hash_sha256
        OR ec.embedding_model<>rc.embedding_model OR ec.embedding_dimension<>rc.embedding_dimension))::int AS invalid_embedding_links,
      (SELECT COUNT(*)::int FROM (SELECT source_version_id,page_start,page_end,chunk_kind,content_hash_sha256,COUNT(*)
        FROM knowledge.rag_chunks WHERE is_active GROUP BY 1,2,3,4,5 HAVING COUNT(*)>1) duplicates) AS duplicate_active_chunks
      FROM knowledge.rag_chunks rc
      JOIN knowledge.sources s ON s.source_id=rc.source_id
      JOIN knowledge.extracted_documents ed ON ed.extracted_document_id=rc.extracted_document_id
      LEFT JOIN knowledge.rag_chunk_embeddings rce ON rce.chunk_id=rc.chunk_id
      LEFT JOIN knowledge.rag_embedding_cache ec USING(embedding_cache_id)`),
    database.query(`SELECT topic,COUNT(*)::int AS chunks FROM knowledge.rag_chunks rc
      CROSS JOIN LATERAL UNNEST(CASE WHEN cardinality(topic_keys)=0 THEN ARRAY['general']::text[] ELSE topic_keys END) topic
      WHERE is_active GROUP BY topic ORDER BY chunks DESC,topic`),
    database.query(`SELECT source_id,COUNT(*)::int AS chunks,COUNT(DISTINCT content_hash_sha256)::int AS unique_chunks
      FROM knowledge.rag_chunks WHERE is_active GROUP BY source_id ORDER BY source_id`),
    database.query(`SELECT
      (SELECT extversion FROM pg_extension WHERE extname='vector') AS vector_version,
      (SELECT value FROM knowledge.settings WHERE key='embedding_model') AS embedding_model,
      (SELECT value::int FROM knowledge.settings WHERE key='embedding_dimension') AS embedding_dimension,
      (SELECT COUNT(*)::int FROM pg_indexes WHERE schemaname='knowledge' AND indexname LIKE 'rag_embedding_cache_hnsw_%') AS vector_indexes,
      (SELECT COUNT(*)::int FROM pg_indexes WHERE schemaname='knowledge' AND indexname IN ('rag_chunks_lexical_gin','rag_chunks_exact_tokens_gin')) AS text_indexes`),
    database.query(`SELECT COUNT(*)::int AS intake_facts,
      COUNT(*) FILTER(WHERE EXISTS(SELECT 1 FROM knowledge.fact_authority_assessments faa
        JOIN knowledge.source_versions sv ON sv.version_id=faa.source_version_id
        WHERE faa.fact_id=fa.fact_id AND faa.is_controlling AND sv.source_id='svpcet-aicte-eoa-report-2026-27'))::int AS aicte_controlled,
      COUNT(*) FILTER(WHERE EXISTS(SELECT 1 FROM knowledge.fact_authority_assessments faa
        JOIN knowledge.source_versions sv ON sv.version_id=faa.source_version_id
        WHERE faa.fact_id=fa.fact_id AND faa.is_controlling AND sv.source_id='svpcet-admissions-hub'))::int AS hub_controlling
      FROM knowledge.fact_assertions fa JOIN knowledge.fact_scopes fs ON fs.fact_scope_id=fa.fact_scope_id
      WHERE fs.fact_type='sanctioned_intake' AND fa.verification_status='verified'`)
  ]);
  const counts = rows(countsResult)[0];
  const violations = rows(violationsResult)[0];
  const config = rows(configResult)[0];
  const intake = rows(intakeResult)[0];
  const ok = Object.values(violations).every((value) => Number(value) === 0)
    && Number(counts.active_chunks) > 0
    && Number(counts.active_chunks) === Number(counts.ready_chunks)
    && Number(config.vector_indexes) > 0
    && Number(config.text_indexes) === 2
    && Number(intake.aicte_controlled) === Number(intake.intake_facts)
    && Number(intake.hub_controlling) === 0;
  return { ok, counts, violations, config, intakeAuthority: intake,
    chunksByTopic: rows(byTopicResult), chunksBySource: rows(bySourceResult) };
}
