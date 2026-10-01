INSERT INTO knowledge.fact_types (fact_type, topic_key, storage_relation, description, is_critical)
VALUES (
  'programme_duration',
  'programmes',
  'knowledge.programme_duration_records',
  'Official programme duration expressed in months.',
  TRUE
)
ON CONFLICT (fact_type) DO UPDATE
SET topic_key = EXCLUDED.topic_key,
    storage_relation = EXCLUDED.storage_relation,
    description = EXCLUDED.description,
    is_critical = EXCLUDED.is_critical;

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.programme_duration_records (
  fact_id TEXT PRIMARY KEY REFERENCES knowledge.fact_assertions(fact_id) ON DELETE CASCADE,
  duration_months INTEGER NOT NULL CHECK (duration_months > 0),
  duration_kind TEXT NOT NULL DEFAULT 'normal'
    CHECK (duration_kind IN ('normal', 'minimum', 'maximum')),
  entry_year INTEGER NOT NULL DEFAULT 1 CHECK (entry_year > 0),
  notes TEXT
);

-- statement-breakpoint
DROP TRIGGER IF EXISTS typed_fact_type_guard ON knowledge.programme_duration_records;

-- statement-breakpoint
CREATE TRIGGER typed_fact_type_guard
BEFORE INSERT OR UPDATE ON knowledge.programme_duration_records
FOR EACH ROW EXECUTE FUNCTION knowledge.enforce_typed_fact_type('programme_duration');

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.fact_extraction_runs (
  extraction_run_id TEXT PRIMARY KEY,
  pipeline_version TEXT NOT NULL,
  academic_year TEXT NOT NULL REFERENCES knowledge.academic_years(academic_year) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'succeeded', 'partially_succeeded', 'failed')),
  eligible_source_count INTEGER NOT NULL DEFAULT 0 CHECK (eligible_source_count >= 0),
  active_source_count INTEGER NOT NULL DEFAULT 0 CHECK (active_source_count >= 0),
  candidate_count INTEGER NOT NULL DEFAULT 0 CHECK (candidate_count >= 0),
  verified_count INTEGER NOT NULL DEFAULT 0 CHECK (verified_count >= 0),
  rejected_count INTEGER NOT NULL DEFAULT 0 CHECK (rejected_count >= 0),
  low_confidence_count INTEGER NOT NULL DEFAULT 0 CHECK (low_confidence_count >= 0),
  conflict_count INTEGER NOT NULL DEFAULT 0 CHECK (conflict_count >= 0),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
  CHECK (completed_at IS NULL OR completed_at >= started_at)
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.fact_extraction_candidates (
  candidate_id TEXT PRIMARY KEY,
  extraction_run_id TEXT NOT NULL REFERENCES knowledge.fact_extraction_runs(extraction_run_id) ON DELETE CASCADE,
  candidate_fingerprint CHAR(64) NOT NULL CHECK (candidate_fingerprint ~ '^[0-9a-f]{64}$'),
  fact_type TEXT NOT NULL REFERENCES knowledge.fact_types(fact_type) ON DELETE RESTRICT,
  source_id TEXT NOT NULL REFERENCES knowledge.sources(source_id) ON DELETE RESTRICT,
  source_version_id TEXT NOT NULL,
  extracted_page_id TEXT,
  extracted_table_id TEXT,
  page_number INTEGER CHECK (page_number IS NULL OR page_number > 0),
  section_label TEXT,
  table_label TEXT,
  evidence_text TEXT NOT NULL DEFAULT '',
  typed_payload JSONB NOT NULL,
  status TEXT NOT NULL
    CHECK (status IN ('candidate', 'verified', 'low_confidence', 'rejected', 'conflict')),
  reason_code TEXT,
  reason_detail TEXT,
  promoted_fact_id TEXT REFERENCES knowledge.fact_assertions(fact_id) ON DELETE RESTRICT,
  access_class TEXT NOT NULL
    CHECK (access_class IN ('public', 'restricted_pii', 'restricted_internal')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (source_version_id, source_id)
    REFERENCES knowledge.source_versions(version_id, source_id) ON DELETE RESTRICT,
  FOREIGN KEY (extracted_page_id)
    REFERENCES knowledge.extracted_pages(extracted_page_id) ON DELETE RESTRICT,
  FOREIGN KEY (extracted_table_id)
    REFERENCES knowledge.extracted_tables(extracted_table_id) ON DELETE RESTRICT,
  UNIQUE (extraction_run_id, candidate_fingerprint),
  CHECK ((status = 'verified') = (promoted_fact_id IS NOT NULL)),
  CHECK (status = 'verified' OR NULLIF(BTRIM(reason_code), '') IS NOT NULL),
  CHECK (access_class <> 'public' OR status <> 'verified' OR BTRIM(evidence_text) <> '')
);

-- statement-breakpoint
CREATE INDEX IF NOT EXISTS fact_extraction_candidates_status_lookup
  ON knowledge.fact_extraction_candidates (status, fact_type, source_id);

-- statement-breakpoint
ALTER TABLE knowledge.fact_evidence
  ADD COLUMN IF NOT EXISTS extracted_page_id TEXT,
  ADD COLUMN IF NOT EXISTS extracted_table_id TEXT,
  ADD COLUMN IF NOT EXISTS evidence_text TEXT NOT NULL DEFAULT '';

-- statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fact_evidence_extracted_page_fk') THEN
    ALTER TABLE knowledge.fact_evidence
      ADD CONSTRAINT fact_evidence_extracted_page_fk
      FOREIGN KEY (extracted_page_id) REFERENCES knowledge.extracted_pages(extracted_page_id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fact_evidence_extracted_table_fk') THEN
    ALTER TABLE knowledge.fact_evidence
      ADD CONSTRAINT fact_evidence_extracted_table_fk
      FOREIGN KEY (extracted_table_id) REFERENCES knowledge.extracted_tables(extracted_table_id) ON DELETE RESTRICT;
  END IF;
END
$$;

-- statement-breakpoint
CREATE OR REPLACE FUNCTION knowledge.enforce_extracted_evidence_locator()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  page_row RECORD;
  table_row RECORD;
BEGIN
  IF NEW.evidence_status = 'verified' AND NEW.extracted_page_id IS NULL THEN
    RAISE EXCEPTION 'verified evidence requires an extracted page locator';
  END IF;

  IF NEW.extracted_page_id IS NOT NULL THEN
    SELECT ep.source_id, ep.version_id, ep.page_number, ep.access_class,
           ep.extraction_status, ed.is_active, ed.extraction_status AS document_status
      INTO page_row
    FROM knowledge.extracted_pages ep
    JOIN knowledge.extracted_documents ed ON ed.extracted_document_id = ep.extracted_document_id
    WHERE ep.extracted_page_id = NEW.extracted_page_id;

    IF page_row.source_id IS NULL
       OR page_row.version_id IS DISTINCT FROM NEW.source_version_id
       OR page_row.page_number IS DISTINCT FROM NEW.page_number THEN
      RAISE EXCEPTION 'evidence source version/page does not match extracted page';
    END IF;
    IF NEW.evidence_status = 'verified'
       AND (NOT page_row.is_active OR page_row.document_status <> 'succeeded'
            OR page_row.extraction_status = 'unreadable') THEN
      RAISE EXCEPTION 'verified evidence requires an active successful extracted page';
    END IF;
    IF NEW.access_class IS DISTINCT FROM page_row.access_class THEN
      RAISE EXCEPTION 'evidence access class must match extracted page';
    END IF;
  END IF;

  IF NEW.extracted_table_id IS NOT NULL THEN
    SELECT et.extracted_document_id, et.page_number, et.access_class, ep.extracted_page_id
      INTO table_row
    FROM knowledge.extracted_tables et
    JOIN knowledge.extracted_pages ep
      ON ep.extracted_document_id = et.extracted_document_id AND ep.page_number = et.page_number
    WHERE et.extracted_table_id = NEW.extracted_table_id;
    IF table_row.extracted_page_id IS DISTINCT FROM NEW.extracted_page_id
       OR table_row.page_number IS DISTINCT FROM NEW.page_number
       OR table_row.access_class IS DISTINCT FROM NEW.access_class THEN
      RAISE EXCEPTION 'evidence table must belong to the selected extracted page';
    END IF;
  END IF;

  IF NEW.evidence_status = 'verified' AND BTRIM(NEW.evidence_text) = '' THEN
    RAISE EXCEPTION 'verified evidence requires an exact evidence excerpt';
  END IF;
  RETURN NEW;
END
$$;

-- statement-breakpoint
DROP TRIGGER IF EXISTS fact_evidence_locator_guard ON knowledge.fact_evidence;

-- statement-breakpoint
CREATE TRIGGER fact_evidence_locator_guard
BEFORE INSERT OR UPDATE OF source_version_id, extracted_page_id, extracted_table_id,
  page_number, evidence_status, evidence_text, access_class
ON knowledge.fact_evidence
FOR EACH ROW EXECUTE FUNCTION knowledge.enforce_extracted_evidence_locator();

-- statement-breakpoint
CREATE OR REPLACE VIEW knowledge.public_typed_facts
WITH (security_barrier = true)
AS
SELECT
  pfa.*,
  CASE pfa.fact_type
    WHEN 'programme_duration' THEN TO_JSONB(pdr)
    WHEN 'eligibility_rule' THEN TO_JSONB(er)
    WHEN 'entrance_exam_requirement' THEN TO_JSONB(eer)
    WHEN 'fee_component' THEN TO_JSONB(fc)
    WHEN 'sanctioned_intake' THEN TO_JSONB(sir)
    WHEN 'programme_code' THEN TO_JSONB(pc)
    WHEN 'required_document' THEN TO_JSONB(dr)
    WHEN 'admission_date' THEN TO_JSONB(ad)
    WHEN 'contact_point' THEN TO_JSONB(cp)
    WHEN 'hostel_fee' THEN TO_JSONB(hfr)
    WHEN 'hostel_capacity' THEN TO_JSONB(hcr)
    WHEN 'hostel_feature' THEN TO_JSONB(hfer)
    WHEN 'transport_fare' THEN TO_JSONB(tfr)
    WHEN 'transport_schedule' THEN TO_JSONB(tsr)
    WHEN 'phd_regulation' THEN TO_JSONB(pr)
    WHEN 'phd_vacancy' THEN TO_JSONB(pvr)
    WHEN 'pet_exam_pattern' THEN TO_JSONB(pep)
    WHEN 'cutoff' THEN TO_JSONB(cr)
    ELSE NULL
  END AS typed_value
FROM knowledge.public_fact_assertions pfa
LEFT JOIN knowledge.programme_duration_records pdr ON pdr.fact_id = pfa.fact_id
LEFT JOIN knowledge.eligibility_rules er ON er.fact_id = pfa.fact_id
LEFT JOIN knowledge.entrance_exam_requirements eer ON eer.fact_id = pfa.fact_id
LEFT JOIN knowledge.fee_components fc ON fc.fact_id = pfa.fact_id
LEFT JOIN knowledge.sanctioned_intake_records sir ON sir.fact_id = pfa.fact_id
LEFT JOIN knowledge.programme_codes pc ON pc.fact_id = pfa.fact_id
LEFT JOIN knowledge.document_requirements dr ON dr.fact_id = pfa.fact_id
LEFT JOIN knowledge.admission_dates ad ON ad.fact_id = pfa.fact_id
LEFT JOIN knowledge.contact_points cp ON cp.fact_id = pfa.fact_id
LEFT JOIN knowledge.hostel_fee_records hfr ON hfr.fact_id = pfa.fact_id
LEFT JOIN knowledge.hostel_capacity_records hcr ON hcr.fact_id = pfa.fact_id
LEFT JOIN knowledge.hostel_feature_records hfer ON hfer.fact_id = pfa.fact_id
LEFT JOIN knowledge.transport_fare_records tfr ON tfr.fact_id = pfa.fact_id
LEFT JOIN knowledge.transport_schedule_records tsr ON tsr.fact_id = pfa.fact_id
LEFT JOIN knowledge.phd_regulations pr ON pr.fact_id = pfa.fact_id
LEFT JOIN knowledge.phd_vacancy_records pvr ON pvr.fact_id = pfa.fact_id
LEFT JOIN knowledge.pet_exam_patterns pep ON pep.fact_id = pfa.fact_id
LEFT JOIN knowledge.cutoff_records cr ON cr.fact_id = pfa.fact_id;
