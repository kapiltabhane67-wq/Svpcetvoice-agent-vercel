CREATE TABLE IF NOT EXISTS knowledge.academic_years (
  academic_year TEXT PRIMARY KEY,
  starts_on DATE,
  ends_on DATE,
  lifecycle_status TEXT NOT NULL DEFAULT 'planned'
    CHECK (lifecycle_status IN ('planned', 'current', 'historical', 'closed')),
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    academic_year ~ '^\d{4}-\d{2}$'
    AND RIGHT(((LEFT(academic_year, 4)::INTEGER + 1)::TEXT), 2) = RIGHT(academic_year, 2)
  ),
  CHECK (ends_on IS NULL OR starts_on IS NULL OR ends_on >= starts_on)
);

-- statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS academic_years_one_active
  ON knowledge.academic_years (is_active)
  WHERE is_active;

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.institutions (
  institution_id TEXT PRIMARY KEY,
  official_name TEXT NOT NULL,
  short_name TEXT,
  lifecycle_status TEXT NOT NULL DEFAULT 'current'
    CHECK (lifecycle_status IN ('planned', 'current', 'historical', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.programmes (
  programme_id TEXT PRIMARY KEY,
  institution_id TEXT NOT NULL REFERENCES knowledge.institutions(institution_id) ON DELETE RESTRICT,
  canonical_name TEXT NOT NULL,
  award_level TEXT NOT NULL
    CHECK (award_level IN ('undergraduate', 'postgraduate', 'doctoral', 'diploma', 'certificate', 'other')),
  programme_family TEXT NOT NULL,
  lifecycle_status TEXT NOT NULL DEFAULT 'current'
    CHECK (lifecycle_status IN ('planned', 'current', 'historical', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (programme_id, institution_id),
  UNIQUE (institution_id, canonical_name)
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.branches (
  branch_id TEXT PRIMARY KEY,
  programme_id TEXT NOT NULL REFERENCES knowledge.programmes(programme_id) ON DELETE RESTRICT,
  canonical_name TEXT NOT NULL,
  branch_kind TEXT NOT NULL DEFAULT 'branch'
    CHECK (branch_kind IN ('branch', 'specialization', 'research_centre', 'track')),
  lifecycle_status TEXT NOT NULL DEFAULT 'current'
    CHECK (lifecycle_status IN ('planned', 'current', 'historical', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (branch_id, programme_id),
  UNIQUE (programme_id, canonical_name)
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.admission_routes (
  route_id TEXT PRIMARY KEY,
  canonical_name TEXT NOT NULL UNIQUE,
  route_kind TEXT NOT NULL
    CHECK (route_kind IN ('first_year', 'direct_second_year', 'cap', 'institute_level', 'minority', 'research', 'other')),
  lifecycle_status TEXT NOT NULL DEFAULT 'current'
    CHECK (lifecycle_status IN ('planned', 'current', 'historical', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.programme_routes (
  programme_id TEXT NOT NULL REFERENCES knowledge.programmes(programme_id) ON DELETE RESTRICT,
  route_id TEXT NOT NULL REFERENCES knowledge.admission_routes(route_id) ON DELETE RESTRICT,
  lifecycle_status TEXT NOT NULL DEFAULT 'current'
    CHECK (lifecycle_status IN ('planned', 'current', 'historical', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (programme_id, route_id)
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.applicant_categories (
  category_id TEXT PRIMARY KEY,
  canonical_name TEXT NOT NULL UNIQUE,
  parent_category_id TEXT REFERENCES knowledge.applicant_categories(category_id) ON DELETE RESTRICT,
  category_kind TEXT NOT NULL DEFAULT 'admission'
    CHECK (category_kind IN ('admission', 'fee', 'scholarship', 'minority', 'candidature', 'other')),
  lifecycle_status TEXT NOT NULL DEFAULT 'current'
    CHECK (lifecycle_status IN ('planned', 'current', 'historical', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (parent_category_id IS NULL OR parent_category_id <> category_id)
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.entrance_exams (
  exam_id TEXT PRIMARY KEY,
  canonical_name TEXT NOT NULL UNIQUE,
  conducting_authority TEXT,
  score_scale TEXT NOT NULL DEFAULT 'not_specified'
    CHECK (score_scale IN ('score', 'percentile', 'rank', 'qualified', 'not_specified')),
  lifecycle_status TEXT NOT NULL DEFAULT 'current'
    CHECK (lifecycle_status IN ('planned', 'current', 'historical', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.knowledge_result_statuses (
  result_status TEXT PRIMARY KEY,
  description TEXT NOT NULL
);

-- statement-breakpoint
INSERT INTO knowledge.knowledge_result_statuses (result_status, description)
VALUES
  ('ok', 'Verified evidence-backed answer is available.'),
  ('needs_clarification', 'The request is ambiguous and needs a missing dimension.'),
  ('not_found', 'No verified fact or usable evidence is available.'),
  ('historical_only', 'Only historical evidence is available for the requested scope.'),
  ('low_confidence', 'Evidence exists but is insufficient for a confident answer.'),
  ('conflict', 'Current authoritative evidence disagrees and remains unresolved.'),
  ('service_unavailable', 'The knowledge service or its database is unavailable.'),
  ('restricted', 'The requested information is not available for public retrieval.')
ON CONFLICT (result_status) DO UPDATE
SET description = EXCLUDED.description;

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.fact_types (
  fact_type TEXT PRIMARY KEY,
  topic_key TEXT NOT NULL,
  storage_relation TEXT NOT NULL,
  description TEXT NOT NULL,
  is_critical BOOLEAN NOT NULL DEFAULT TRUE,
  lifecycle_status TEXT NOT NULL DEFAULT 'current'
    CHECK (lifecycle_status IN ('current', 'historical', 'inactive'))
);

-- statement-breakpoint
INSERT INTO knowledge.fact_types (fact_type, topic_key, storage_relation, description)
VALUES
  ('eligibility_rule', 'eligibility', 'knowledge.eligibility_rules', 'Typed admission eligibility criterion.'),
  ('entrance_exam_requirement', 'entrance_exam', 'knowledge.entrance_exam_requirements', 'Accepted or required entrance examination rule.'),
  ('fee_component', 'fees', 'knowledge.fee_components', 'Individual monetary component in a fee schedule row.'),
  ('sanctioned_intake', 'intake', 'knowledge.sanctioned_intake_records', 'Sanctioned intake, never a vacancy claim.'),
  ('programme_code', 'codes', 'knowledge.programme_codes', 'Institute, programme, option or authority code.'),
  ('required_document', 'documents', 'knowledge.document_requirements', 'Required, conditional or optional admission document.'),
  ('admission_date', 'dates', 'knowledge.admission_dates', 'Admission event date or deadline.'),
  ('contact_point', 'contacts', 'knowledge.contact_points', 'Official public or restricted contact point.'),
  ('hostel_fee', 'hostel', 'knowledge.hostel_fee_records', 'Hostel fee or deposit amount.'),
  ('hostel_capacity', 'hostel', 'knowledge.hostel_capacity_records', 'Hostel capacity fact.'),
  ('hostel_feature', 'hostel', 'knowledge.hostel_feature_records', 'Hostel availability or facility fact.'),
  ('transport_fare', 'transport', 'knowledge.transport_fare_records', 'Transport fare amount.'),
  ('transport_schedule', 'transport', 'knowledge.transport_schedule_records', 'Transport timing or service schedule.'),
  ('phd_regulation', 'phd', 'knowledge.phd_regulations', 'Structured Ph.D. rule or requirement.'),
  ('phd_vacancy', 'phd', 'knowledge.phd_vacancy_records', 'Time-bound Ph.D. research vacancy count.'),
  ('pet_exam_pattern', 'phd_pet', 'knowledge.pet_exam_patterns', 'PET examination pattern and qualifying rule.'),
  ('cutoff', 'cutoff', 'knowledge.cutoff_records', 'Fully dimensioned cutoff record.')
ON CONFLICT (fact_type) DO UPDATE
SET topic_key = EXCLUDED.topic_key,
    storage_relation = EXCLUDED.storage_relation,
    description = EXCLUDED.description,
    is_critical = EXCLUDED.is_critical;

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.fact_scopes (
  fact_scope_id TEXT PRIMARY KEY,
  scope_fingerprint CHAR(64) NOT NULL UNIQUE CHECK (scope_fingerprint ~ '^[0-9a-f]{64}$'),
  fact_type TEXT NOT NULL REFERENCES knowledge.fact_types(fact_type) ON DELETE RESTRICT,
  topic_key TEXT NOT NULL,
  field_key TEXT NOT NULL,
  academic_year TEXT NOT NULL REFERENCES knowledge.academic_years(academic_year) ON DELETE RESTRICT,
  institution_id TEXT NOT NULL REFERENCES knowledge.institutions(institution_id) ON DELETE RESTRICT,
  programme_id TEXT,
  branch_id TEXT,
  route_id TEXT,
  category_id TEXT REFERENCES knowledge.applicant_categories(category_id) ON DELETE RESTRICT,
  gender_scope TEXT NOT NULL DEFAULT 'all'
    CHECK (gender_scope IN ('all', 'female', 'male', 'other')),
  domicile_scope TEXT NOT NULL DEFAULT 'all',
  minority_scope TEXT NOT NULL DEFAULT 'all'
    CHECK (minority_scope IN ('all', 'minority', 'non_minority')),
  access_class TEXT NOT NULL DEFAULT 'public'
    CHECK (access_class IN ('public', 'restricted_pii', 'restricted_internal')),
  provenance JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (programme_id, institution_id)
    REFERENCES knowledge.programmes(programme_id, institution_id) ON DELETE RESTRICT,
  FOREIGN KEY (branch_id, programme_id)
    REFERENCES knowledge.branches(branch_id, programme_id) ON DELETE RESTRICT,
  FOREIGN KEY (programme_id, route_id)
    REFERENCES knowledge.programme_routes(programme_id, route_id) ON DELETE RESTRICT,
  CHECK (branch_id IS NULL OR programme_id IS NOT NULL),
  CHECK (route_id IS NULL OR programme_id IS NOT NULL)
);

-- statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS fact_scopes_unique_dimensions
  ON knowledge.fact_scopes (
    fact_type,
    topic_key,
    field_key,
    academic_year,
    institution_id,
    COALESCE(programme_id, '*'),
    COALESCE(branch_id, '*'),
    COALESCE(route_id, '*'),
    COALESCE(category_id, '*'),
    gender_scope,
    domicile_scope,
    minority_scope,
    access_class
  );

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.fact_assertions (
  fact_id TEXT PRIMARY KEY,
  fact_scope_id TEXT NOT NULL REFERENCES knowledge.fact_scopes(fact_scope_id) ON DELETE CASCADE,
  value_fingerprint CHAR(64) NOT NULL CHECK (value_fingerprint ~ '^[0-9a-f]{64}$'),
  effective_from DATE,
  effective_to DATE,
  record_status TEXT NOT NULL DEFAULT 'current'
    CHECK (record_status IN ('planned', 'current', 'historical', 'inactive')),
  verification_status TEXT NOT NULL DEFAULT 'candidate_unverified'
    CHECK (verification_status IN ('candidate_unverified', 'verified', 'needs_review', 'rejected')),
  conflict_status TEXT NOT NULL DEFAULT 'none'
    CHECK (conflict_status IN ('none', 'potential', 'confirmed', 'resolved')),
  access_class TEXT NOT NULL DEFAULT 'public'
    CHECK (access_class IN ('public', 'restricted_pii', 'restricted_internal')),
  public_retrieval BOOLEAN NOT NULL DEFAULT FALSE,
  confidence NUMERIC(5,4) CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
  supersedes_fact_id TEXT REFERENCES knowledge.fact_assertions(fact_id) ON DELETE RESTRICT,
  provenance JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from),
  CHECK (supersedes_fact_id IS NULL OR supersedes_fact_id <> fact_id),
  CHECK (NOT public_retrieval OR (access_class = 'public' AND verification_status = 'verified'))
);

-- statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS fact_assertions_no_duplicate_value
  ON knowledge.fact_assertions (
    fact_scope_id,
    value_fingerprint,
    COALESCE(effective_from, DATE '0001-01-01'),
    COALESCE(effective_to, DATE '9999-12-31')
  );

-- statement-breakpoint
CREATE INDEX IF NOT EXISTS fact_assertions_lookup
  ON knowledge.fact_assertions (fact_scope_id, record_status, verification_status, conflict_status);

-- statement-breakpoint
CREATE OR REPLACE FUNCTION knowledge.enforce_fact_scope_access()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  scope_access TEXT;
BEGIN
  SELECT access_class INTO scope_access
  FROM knowledge.fact_scopes
  WHERE fact_scope_id = NEW.fact_scope_id;

  IF scope_access <> 'public' AND NEW.access_class <> scope_access THEN
    RAISE EXCEPTION 'restricted fact scope and fact assertion access classes must match';
  END IF;

  IF NEW.public_retrieval AND scope_access <> 'public' THEN
    RAISE EXCEPTION 'restricted fact scopes cannot be enabled for public retrieval';
  END IF;

  RETURN NEW;
END
$$;

-- statement-breakpoint
DROP TRIGGER IF EXISTS fact_scope_access_guard ON knowledge.fact_assertions;

-- statement-breakpoint
CREATE TRIGGER fact_scope_access_guard
BEFORE INSERT OR UPDATE OF fact_scope_id, access_class, public_retrieval ON knowledge.fact_assertions
FOR EACH ROW EXECUTE FUNCTION knowledge.enforce_fact_scope_access();

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.fact_evidence (
  fact_evidence_id TEXT PRIMARY KEY,
  fact_id TEXT NOT NULL REFERENCES knowledge.fact_assertions(fact_id) ON DELETE CASCADE,
  source_version_id TEXT NOT NULL REFERENCES knowledge.source_versions(version_id) ON DELETE RESTRICT,
  evidence_role TEXT NOT NULL DEFAULT 'supporting'
    CHECK (evidence_role IN ('primary', 'supporting', 'contradicting')),
  evidence_status TEXT NOT NULL DEFAULT 'candidate_unverified'
    CHECK (evidence_status IN ('candidate_unverified', 'verified', 'rejected', 'unreadable')),
  locator_key TEXT NOT NULL,
  page_number INTEGER CHECK (page_number IS NULL OR page_number > 0),
  section_label TEXT,
  table_label TEXT,
  row_key TEXT,
  column_key TEXT,
  evidence_hash CHAR(64) CHECK (evidence_hash IS NULL OR evidence_hash ~ '^[0-9a-f]{64}$'),
  access_class TEXT NOT NULL DEFAULT 'public'
    CHECK (access_class IN ('public', 'restricted_pii', 'restricted_internal')),
  public_retrieval BOOLEAN NOT NULL DEFAULT FALSE,
  provenance JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (fact_id, source_version_id, locator_key, evidence_role),
  CHECK (NOT public_retrieval OR access_class = 'public')
);

-- statement-breakpoint
ALTER TABLE knowledge.source_authority_rules
  ADD COLUMN IF NOT EXISTS institution_id TEXT,
  ADD COLUMN IF NOT EXISTS programme_id TEXT,
  ADD COLUMN IF NOT EXISTS branch_id TEXT,
  ADD COLUMN IF NOT EXISTS route_id TEXT,
  ADD COLUMN IF NOT EXISTS tie_behavior TEXT NOT NULL DEFAULT 'conflict'
    CHECK (tie_behavior IN ('conflict', 'manual_review')),
  ADD COLUMN IF NOT EXISTS effective_from DATE,
  ADD COLUMN IF NOT EXISTS effective_to DATE;

-- statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'source_authority_rules_institution_fk') THEN
    ALTER TABLE knowledge.source_authority_rules
      ADD CONSTRAINT source_authority_rules_institution_fk
      FOREIGN KEY (institution_id) REFERENCES knowledge.institutions(institution_id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'source_authority_rules_programme_fk') THEN
    ALTER TABLE knowledge.source_authority_rules
      ADD CONSTRAINT source_authority_rules_programme_fk
      FOREIGN KEY (programme_id) REFERENCES knowledge.programmes(programme_id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'source_authority_rules_branch_fk') THEN
    ALTER TABLE knowledge.source_authority_rules
      ADD CONSTRAINT source_authority_rules_branch_fk
      FOREIGN KEY (branch_id) REFERENCES knowledge.branches(branch_id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'source_authority_rules_route_fk') THEN
    ALTER TABLE knowledge.source_authority_rules
      ADD CONSTRAINT source_authority_rules_route_fk
      FOREIGN KEY (route_id) REFERENCES knowledge.admission_routes(route_id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'source_authority_rules_effective_dates_check') THEN
    ALTER TABLE knowledge.source_authority_rules
      ADD CONSTRAINT source_authority_rules_effective_dates_check
      CHECK (effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from);
  END IF;
END
$$;

-- statement-breakpoint
DROP INDEX IF EXISTS knowledge.source_authority_rules_unique_scope;

-- statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS source_authority_rules_unique_scope
  ON knowledge.source_authority_rules (
    topic_key,
    field_key,
    academic_year,
    authority_group,
    source_id,
    COALESCE(institution_id, '*'),
    COALESCE(programme_id, '*'),
    COALESCE(branch_id, '*'),
    COALESCE(route_id, '*'),
    COALESCE(effective_from, DATE '0001-01-01'),
    COALESCE(effective_to, DATE '9999-12-31')
  );

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.fact_authority_assessments (
  authority_assessment_id TEXT PRIMARY KEY,
  fact_id TEXT NOT NULL REFERENCES knowledge.fact_assertions(fact_id) ON DELETE CASCADE,
  source_version_id TEXT NOT NULL REFERENCES knowledge.source_versions(version_id) ON DELETE RESTRICT,
  authority_rule_id BIGINT NOT NULL REFERENCES knowledge.source_authority_rules(authority_rule_id) ON DELETE RESTRICT,
  priority_snapshot INTEGER NOT NULL CHECK (priority_snapshot >= 0),
  assessment_outcome TEXT NOT NULL
    CHECK (assessment_outcome IN ('supports', 'contradicts', 'tied', 'not_applicable')),
  is_controlling BOOLEAN NOT NULL DEFAULT FALSE,
  assessed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  assessor_version TEXT NOT NULL,
  provenance JSONB NOT NULL DEFAULT '{}'::JSONB,
  UNIQUE (fact_id, source_version_id, authority_rule_id)
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.fact_conflict_groups (
  conflict_group_id TEXT PRIMARY KEY,
  fact_scope_id TEXT NOT NULL REFERENCES knowledge.fact_scopes(fact_scope_id) ON DELETE CASCADE,
  conflict_state TEXT NOT NULL DEFAULT 'open'
    CHECK (conflict_state IN ('open', 'resolved', 'historical_only', 'dismissed')),
  conflict_reason TEXT NOT NULL,
  resolution_note TEXT,
  resolution_authority_rule_id BIGINT REFERENCES knowledge.source_authority_rules(authority_rule_id) ON DELETE RESTRICT,
  resolved_fact_id TEXT REFERENCES knowledge.fact_assertions(fact_id) ON DELETE RESTRICT,
  access_class TEXT NOT NULL DEFAULT 'public'
    CHECK (access_class IN ('public', 'restricted_pii', 'restricted_internal')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ,
  CHECK ((conflict_state = 'resolved' AND resolved_fact_id IS NOT NULL) OR conflict_state <> 'resolved'),
  CHECK ((conflict_state = 'resolved' AND resolved_at IS NOT NULL) OR conflict_state <> 'resolved')
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.fact_conflict_members (
  conflict_group_id TEXT NOT NULL REFERENCES knowledge.fact_conflict_groups(conflict_group_id) ON DELETE CASCADE,
  fact_id TEXT NOT NULL REFERENCES knowledge.fact_assertions(fact_id) ON DELETE CASCADE,
  member_role TEXT NOT NULL DEFAULT 'disputed'
    CHECK (member_role IN ('disputed', 'selected', 'rejected', 'historical')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (conflict_group_id, fact_id)
);

-- statement-breakpoint
CREATE OR REPLACE FUNCTION knowledge.enforce_fact_evidence_access()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  fact_access TEXT;
  fact_public BOOLEAN;
  source_access TEXT;
  source_public BOOLEAN;
BEGIN
  SELECT access_class, public_retrieval
    INTO fact_access, fact_public
  FROM knowledge.fact_assertions
  WHERE fact_id = NEW.fact_id;

  SELECT s.access_class, s.public_retrieval
    INTO source_access, source_public
  FROM knowledge.source_versions sv
  JOIN knowledge.sources s ON s.source_id = sv.source_id
  WHERE sv.version_id = NEW.source_version_id;

  IF source_access = 'restricted_pii'
     AND fact_access NOT IN ('restricted_pii', 'restricted_internal') THEN
    RAISE EXCEPTION 'restricted PII evidence cannot support a public fact';
  END IF;

  IF source_access = 'restricted_internal' AND fact_access <> 'restricted_internal' THEN
    RAISE EXCEPTION 'restricted internal evidence requires a restricted internal fact';
  END IF;

  IF source_access = 'restricted_pii'
     AND NEW.access_class NOT IN ('restricted_pii', 'restricted_internal') THEN
    RAISE EXCEPTION 'restricted PII evidence cannot be classified as public';
  END IF;

  IF source_access = 'restricted_internal' AND NEW.access_class <> 'restricted_internal' THEN
    RAISE EXCEPTION 'restricted internal evidence must remain restricted internal';
  END IF;

  IF NEW.public_retrieval
     AND (NOT fact_public OR fact_access <> 'public' OR source_access <> 'public' OR NOT source_public) THEN
    RAISE EXCEPTION 'public evidence requires a verified public fact and a public-retrieval source';
  END IF;

  RETURN NEW;
END
$$;

-- statement-breakpoint
DROP TRIGGER IF EXISTS fact_evidence_access_guard ON knowledge.fact_evidence;

-- statement-breakpoint
CREATE TRIGGER fact_evidence_access_guard
BEFORE INSERT OR UPDATE ON knowledge.fact_evidence
FOR EACH ROW EXECUTE FUNCTION knowledge.enforce_fact_evidence_access();

-- statement-breakpoint
CREATE OR REPLACE FUNCTION knowledge.enforce_verified_fact_evidence()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.verification_status = 'verified'
     AND NOT EXISTS (
       SELECT 1
       FROM knowledge.fact_evidence fe
       WHERE fe.fact_id = NEW.fact_id
         AND fe.evidence_status = 'verified'
     ) THEN
    RAISE EXCEPTION 'a verified fact requires at least one verified evidence record';
  END IF;
  RETURN NEW;
END
$$;

-- statement-breakpoint
DROP TRIGGER IF EXISTS verified_fact_evidence_guard ON knowledge.fact_assertions;

-- statement-breakpoint
CREATE TRIGGER verified_fact_evidence_guard
BEFORE INSERT OR UPDATE OF verification_status ON knowledge.fact_assertions
FOR EACH ROW EXECUTE FUNCTION knowledge.enforce_verified_fact_evidence();

-- statement-breakpoint
CREATE OR REPLACE FUNCTION knowledge.prevent_last_verified_evidence_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.evidence_status = 'verified'
     AND EXISTS (
       SELECT 1 FROM knowledge.fact_assertions
       WHERE fact_id = OLD.fact_id AND verification_status = 'verified'
     )
     AND NOT EXISTS (
       SELECT 1 FROM knowledge.fact_evidence
       WHERE fact_id = OLD.fact_id
         AND fact_evidence_id <> OLD.fact_evidence_id
         AND evidence_status = 'verified'
     ) THEN
    RAISE EXCEPTION 'cannot remove the final verified evidence from a verified fact';
  END IF;
  RETURN OLD;
END
$$;

-- statement-breakpoint
DROP TRIGGER IF EXISTS last_verified_evidence_delete_guard ON knowledge.fact_evidence;

-- statement-breakpoint
CREATE TRIGGER last_verified_evidence_delete_guard
BEFORE DELETE ON knowledge.fact_evidence
FOR EACH ROW EXECUTE FUNCTION knowledge.prevent_last_verified_evidence_delete();

-- statement-breakpoint
CREATE OR REPLACE FUNCTION knowledge.enforce_conflict_member_scope()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  group_scope TEXT;
  member_scope TEXT;
BEGIN
  SELECT fact_scope_id INTO group_scope
  FROM knowledge.fact_conflict_groups
  WHERE conflict_group_id = NEW.conflict_group_id;

  SELECT fact_scope_id INTO member_scope
  FROM knowledge.fact_assertions
  WHERE fact_id = NEW.fact_id;

  IF group_scope IS DISTINCT FROM member_scope THEN
    RAISE EXCEPTION 'all members of a fact conflict must share the same fact scope';
  END IF;

  UPDATE knowledge.fact_assertions
  SET conflict_status = 'confirmed', updated_at = NOW()
  WHERE fact_id = NEW.fact_id AND conflict_status <> 'resolved';

  RETURN NEW;
END
$$;

-- statement-breakpoint
DROP TRIGGER IF EXISTS fact_conflict_member_scope_guard ON knowledge.fact_conflict_members;

-- statement-breakpoint
CREATE TRIGGER fact_conflict_member_scope_guard
BEFORE INSERT OR UPDATE ON knowledge.fact_conflict_members
FOR EACH ROW EXECUTE FUNCTION knowledge.enforce_conflict_member_scope();

-- statement-breakpoint
CREATE OR REPLACE VIEW knowledge.public_fact_assertions
WITH (security_barrier = true)
AS
SELECT
  fa.fact_id,
  fa.fact_scope_id,
  fs.fact_type,
  fs.topic_key,
  fs.field_key,
  fs.academic_year,
  fs.institution_id,
  fs.programme_id,
  fs.branch_id,
  fs.route_id,
  fs.category_id,
  fs.gender_scope,
  fs.domicile_scope,
  fs.minority_scope,
  fa.effective_from,
  fa.effective_to,
  fa.record_status,
  fa.conflict_status,
  fa.confidence
FROM knowledge.fact_assertions fa
JOIN knowledge.fact_scopes fs ON fs.fact_scope_id = fa.fact_scope_id
WHERE fa.public_retrieval
  AND fa.access_class = 'public'
  AND fs.access_class = 'public'
  AND fa.verification_status = 'verified';

-- statement-breakpoint
CREATE OR REPLACE VIEW knowledge.public_fact_evidence
WITH (security_barrier = true)
AS
SELECT
  fe.fact_evidence_id,
  fe.fact_id,
  fe.source_version_id,
  sv.source_id,
  s.title AS source_title,
  s.canonical_uri AS canonical_url,
  fe.evidence_role,
  fe.locator_key,
  fe.page_number,
  fe.section_label,
  fe.table_label,
  fe.row_key,
  fe.column_key
FROM knowledge.fact_evidence fe
JOIN knowledge.fact_assertions fa ON fa.fact_id = fe.fact_id
JOIN knowledge.source_versions sv ON sv.version_id = fe.source_version_id
JOIN knowledge.sources s ON s.source_id = sv.source_id
WHERE fe.public_retrieval
  AND fe.access_class = 'public'
  AND fe.evidence_status = 'verified'
  AND fa.public_retrieval
  AND fa.access_class = 'public'
  AND fa.verification_status = 'verified'
  AND s.public_retrieval
  AND s.access_class = 'public';
