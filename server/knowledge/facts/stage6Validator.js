const rows = (result) => Array.isArray(result) ? result : (result?.rows || []);

export async function validateVerifiedFacts(database) {
  const [summaryResult, violationsResult, coverageResult, evidenceResult, runResult] = await Promise.all([
    database.query(`SELECT fs.fact_type, fa.record_status, fa.verification_status, fa.conflict_status,
      COUNT(*)::int AS count FROM knowledge.fact_assertions fa
      JOIN knowledge.fact_scopes fs USING(fact_scope_id)
      WHERE fa.fact_id LIKE 's6_fact_%'
      GROUP BY fs.fact_type,fa.record_status,fa.verification_status,fa.conflict_status
      ORDER BY fs.fact_type,fa.verification_status`),
    database.query(`
      WITH violations AS (
        SELECT fa.fact_id, 'verified_without_evidence' AS problem
        FROM knowledge.fact_assertions fa
        WHERE fa.fact_id LIKE 's6_fact_%' AND fa.verification_status='verified'
          AND NOT EXISTS (SELECT 1 FROM knowledge.fact_evidence fe
            WHERE fe.fact_id=fa.fact_id AND fe.evidence_status='verified')
        UNION ALL
        SELECT fa.fact_id, 'public_fact_restricted_evidence'
        FROM knowledge.fact_assertions fa JOIN knowledge.fact_evidence fe USING(fact_id)
        JOIN knowledge.source_versions sv ON sv.version_id=fe.source_version_id
        JOIN knowledge.sources s ON s.source_id=sv.source_id
        WHERE fa.fact_id LIKE 's6_fact_%' AND fa.access_class='public' AND s.access_class<>'public'
        UNION ALL
        SELECT fe.fact_id, 'orphan_extracted_page'
        FROM knowledge.fact_evidence fe LEFT JOIN knowledge.extracted_pages ep
          ON ep.extracted_page_id=fe.extracted_page_id
        WHERE fe.fact_id LIKE 's6_fact_%' AND ep.extracted_page_id IS NULL
        UNION ALL
        SELECT fa.fact_id, 'verified_evidence_not_active'
        FROM knowledge.fact_assertions fa JOIN knowledge.fact_evidence fe USING(fact_id)
        JOIN knowledge.extracted_pages ep ON ep.extracted_page_id=fe.extracted_page_id
        JOIN knowledge.extracted_documents ed ON ed.extracted_document_id=ep.extracted_document_id
        WHERE fa.fact_id LIKE 's6_fact_%' AND fa.verification_status='verified'
          AND (NOT ed.is_active OR ed.extraction_status<>'succeeded')
        UNION ALL
        SELECT fa.fact_id, 'intake_labelled_vacancy'
        FROM knowledge.fact_assertions fa JOIN knowledge.fact_scopes fs USING(fact_scope_id)
        JOIN knowledge.sanctioned_intake_records sir USING(fact_id)
        WHERE fa.fact_id LIKE 's6_fact_%' AND (fs.field_key ILIKE '%vacancy%' OR sir.approving_authority='vacancy')
        UNION ALL
        SELECT fa.fact_id, 'historical_public_as_current'
        FROM knowledge.fact_assertions fa JOIN knowledge.fact_evidence fe USING(fact_id)
        JOIN knowledge.source_versions sv ON sv.version_id=fe.source_version_id
        JOIN knowledge.sources s ON s.source_id=sv.source_id
        WHERE fa.fact_id LIKE 's6_fact_%' AND fa.record_status='current'
          AND s.classification='historical' AND fa.public_retrieval
      ) SELECT * FROM violations ORDER BY problem,fact_id
    `),
    database.query(`SELECT COALESCE(fs.programme_id,'institution') AS programme_id,
      COUNT(*)::int AS verified_facts, COUNT(DISTINCT fs.branch_id)::int AS branches
      FROM knowledge.fact_assertions fa JOIN knowledge.fact_scopes fs USING(fact_scope_id)
      WHERE fa.fact_id LIKE 's6_fact_%' AND fa.verification_status='verified'
      GROUP BY COALESCE(fs.programme_id,'institution') ORDER BY programme_id`),
    database.query(`SELECT COUNT(*)::int AS evidence_links,
      COUNT(DISTINCT fact_id)::int AS facts_with_evidence,
      COUNT(DISTINCT source_version_id)::int AS source_versions,
      COUNT(*) FILTER (WHERE evidence_role='supporting')::int AS supporting_links
      FROM knowledge.fact_evidence WHERE fact_id LIKE 's6_fact_%'`),
    database.query(`SELECT * FROM knowledge.fact_extraction_runs
      WHERE pipeline_version='stage6-verified-facts-v1' ORDER BY started_at DESC LIMIT 1`)
  ]);
  const violations = rows(violationsResult);
  const duplicateResult = await database.query(`SELECT fact_scope_id,value_fingerprint,COUNT(*)::int AS count
    FROM knowledge.fact_assertions WHERE fact_id LIKE 's6_fact_%'
    GROUP BY fact_scope_id,value_fingerprint HAVING COUNT(*)>1`);
  const codeTypeResult = await database.query(`SELECT COUNT(*)::int AS bad_codes
    FROM knowledge.programme_codes pc JOIN knowledge.fact_assertions fa USING(fact_id)
    WHERE fa.fact_id LIKE 's6_fact_%' AND pg_typeof(pc.code_value)::text <> 'text'`);
  const conflictResult = await database.query(`SELECT COUNT(*)::int AS conflicts
    FROM knowledge.fact_extraction_candidates WHERE status='conflict'
      AND extraction_run_id=(SELECT extraction_run_id FROM knowledge.fact_extraction_runs
        WHERE pipeline_version='stage6-verified-facts-v1' ORDER BY started_at DESC LIMIT 1)`);
  return {
    ok: violations.length === 0 && rows(duplicateResult).length === 0
      && rows(codeTypeResult)[0].bad_codes === 0 && rows(conflictResult)[0].conflicts > 0,
    summary: rows(summaryResult),
    violations,
    duplicateLogicalFacts: rows(duplicateResult),
    coverage: rows(coverageResult),
    evidence: rows(evidenceResult)[0],
    latestRun: rows(runResult)[0],
    conflictsRetained: rows(conflictResult)[0].conflicts,
    codesStoredAsText: rows(codeTypeResult)[0].bad_codes === 0
  };
}

