-- The existing RAG generation remains intact. This additional revision covers
-- fact/authority/access/conflict changes as well as index and configuration changes.
CREATE TABLE IF NOT EXISTS knowledge.service_revision (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  revision BIGINT NOT NULL DEFAULT 1 CHECK (revision > 0),
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- statement-breakpoint
INSERT INTO knowledge.service_revision(singleton) VALUES(TRUE) ON CONFLICT DO NOTHING;
-- statement-breakpoint
CREATE OR REPLACE FUNCTION knowledge.bump_service_revision()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND
    (TO_JSONB(NEW) - ARRAY['updated_at','assessed_at','created_at']) IS NOT DISTINCT FROM
    (TO_JSONB(OLD) - ARRAY['updated_at','assessed_at','created_at']) THEN
    RETURN NULL;
  END IF;
  UPDATE knowledge.service_revision SET revision=revision+1,changed_at=NOW() WHERE singleton;
  RETURN NULL;
END $$;
-- statement-breakpoint
DO $$
DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'settings','academic_years','institutions','programmes','branches','admission_routes','programme_routes',
    'applicant_categories','entrance_exams','sources','source_versions','source_authority_rules',
    'source_conflicts','source_conflict_sources','source_applicability','source_relationships','source_discoveries',
    'fact_scopes','fact_assertions','fact_evidence','fact_authority_assessments',
    'fact_conflict_groups','fact_conflict_members','fact_extraction_candidates',
    'programme_duration_records','eligibility_rules','entrance_exam_requirements',
    'fee_schedules','fee_schedule_rows','fee_components','sanctioned_intake_records','programme_codes',
    'document_requirements','admission_dates','contact_points','hostel_facilities',
    'hostel_fee_records','hostel_capacity_records','hostel_feature_records','transport_fare_records',
    'transport_schedule_records','phd_regulations','phd_vacancy_records','pet_exam_patterns','cutoff_records',
    'extracted_documents','rag_chunks','rag_chunk_embeddings','rag_embedding_cache','rag_chunk_provenance'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS service_revision_changed ON knowledge.%I',table_name);
    EXECUTE format('CREATE TRIGGER service_revision_changed AFTER INSERT OR UPDATE OR DELETE ON knowledge.%I FOR EACH ROW EXECUTE FUNCTION knowledge.bump_service_revision()',table_name);
  END LOOP;
END $$;
