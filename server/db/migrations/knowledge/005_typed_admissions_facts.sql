CREATE TABLE IF NOT EXISTS knowledge.eligibility_rules (
  fact_id TEXT PRIMARY KEY REFERENCES knowledge.fact_assertions(fact_id) ON DELETE CASCADE,
  criterion_code TEXT NOT NULL,
  value_kind TEXT NOT NULL
    CHECK (value_kind IN ('percentage', 'number', 'integer', 'duration_months', 'qualification', 'subject', 'boolean', 'text')),
  comparison_operator TEXT
    CHECK (comparison_operator IS NULL OR comparison_operator IN ('eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'not_in')),
  percentage_value NUMERIC(5,2) CHECK (percentage_value IS NULL OR (percentage_value >= 0 AND percentage_value <= 100)),
  numeric_value NUMERIC(16,4),
  integer_value INTEGER,
  duration_months INTEGER CHECK (duration_months IS NULL OR duration_months >= 0),
  text_value TEXT,
  boolean_value BOOLEAN,
  unit_code TEXT,
  condition_data JSONB NOT NULL DEFAULT '{}'::JSONB,
  CHECK (num_nonnulls(percentage_value, numeric_value, integer_value, duration_months, text_value, boolean_value) = 1),
  CHECK (
    (value_kind = 'percentage' AND percentage_value IS NOT NULL) OR
    (value_kind = 'number' AND numeric_value IS NOT NULL) OR
    (value_kind = 'integer' AND integer_value IS NOT NULL) OR
    (value_kind = 'duration_months' AND duration_months IS NOT NULL) OR
    (value_kind IN ('qualification', 'subject', 'text') AND text_value IS NOT NULL) OR
    (value_kind = 'boolean' AND boolean_value IS NOT NULL)
  ),
  CHECK (value_kind NOT IN ('percentage', 'number', 'integer', 'duration_months') OR comparison_operator IS NOT NULL)
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.entrance_exam_requirements (
  fact_id TEXT PRIMARY KEY REFERENCES knowledge.fact_assertions(fact_id) ON DELETE CASCADE,
  exam_id TEXT NOT NULL REFERENCES knowledge.entrance_exams(exam_id) ON DELETE RESTRICT,
  requirement_type TEXT NOT NULL
    CHECK (requirement_type IN ('required', 'accepted', 'preferred', 'alternative', 'exempt')),
  score_requirement TEXT NOT NULL DEFAULT 'valid_score'
    CHECK (score_requirement IN ('valid_score', 'qualified', 'non_zero', 'minimum_score', 'minimum_percentile', 'maximum_rank', 'not_applicable')),
  minimum_score NUMERIC(16,4),
  minimum_percentile NUMERIC(6,3) CHECK (minimum_percentile IS NULL OR (minimum_percentile >= 0 AND minimum_percentile <= 100)),
  maximum_rank BIGINT CHECK (maximum_rank IS NULL OR maximum_rank > 0),
  exam_academic_year TEXT REFERENCES knowledge.academic_years(academic_year) ON DELETE RESTRICT,
  condition_data JSONB NOT NULL DEFAULT '{}'::JSONB,
  CHECK (num_nonnulls(minimum_score, minimum_percentile, maximum_rank) <= 1),
  CHECK ((score_requirement = 'minimum_score') = (minimum_score IS NOT NULL)),
  CHECK ((score_requirement = 'minimum_percentile') = (minimum_percentile IS NOT NULL)),
  CHECK ((score_requirement = 'maximum_rank') = (maximum_rank IS NOT NULL))
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.fee_schedules (
  fee_schedule_id TEXT PRIMARY KEY,
  academic_year TEXT NOT NULL REFERENCES knowledge.academic_years(academic_year) ON DELETE RESTRICT,
  institution_id TEXT NOT NULL,
  programme_id TEXT NOT NULL,
  branch_id TEXT,
  route_id TEXT,
  schedule_name TEXT NOT NULL,
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  schedule_status TEXT NOT NULL DEFAULT 'current'
    CHECK (schedule_status IN ('planned', 'current', 'historical', 'inactive')),
  access_class TEXT NOT NULL DEFAULT 'public'
    CHECK (access_class IN ('public', 'restricted_pii', 'restricted_internal')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (programme_id, institution_id)
    REFERENCES knowledge.programmes(programme_id, institution_id) ON DELETE RESTRICT,
  FOREIGN KEY (branch_id, programme_id)
    REFERENCES knowledge.branches(branch_id, programme_id) ON DELETE RESTRICT,
  FOREIGN KEY (programme_id, route_id)
    REFERENCES knowledge.programme_routes(programme_id, route_id) ON DELETE RESTRICT
);

-- statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS fee_schedules_unique_scope
  ON knowledge.fee_schedules (
    academic_year,
    institution_id,
    programme_id,
    COALESCE(branch_id, '*'),
    COALESCE(route_id, '*'),
    schedule_name,
    schedule_status
  );

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.fee_schedule_rows (
  fee_row_id TEXT PRIMARY KEY,
  fee_schedule_id TEXT NOT NULL REFERENCES knowledge.fee_schedules(fee_schedule_id) ON DELETE CASCADE,
  category_id TEXT REFERENCES knowledge.applicant_categories(category_id) ON DELETE RESTRICT,
  gender_scope TEXT NOT NULL DEFAULT 'all'
    CHECK (gender_scope IN ('all', 'female', 'male', 'other')),
  domicile_scope TEXT NOT NULL DEFAULT 'all',
  minority_scope TEXT NOT NULL DEFAULT 'all'
    CHECK (minority_scope IN ('all', 'minority', 'non_minority')),
  row_label TEXT NOT NULL,
  condition_data JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS fee_schedule_rows_unique_dimensions
  ON knowledge.fee_schedule_rows (
    fee_schedule_id,
    COALESCE(category_id, '*'),
    gender_scope,
    domicile_scope,
    minority_scope,
    row_label
  );

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.fee_components (
  fact_id TEXT PRIMARY KEY REFERENCES knowledge.fact_assertions(fact_id) ON DELETE CASCADE,
  fee_row_id TEXT NOT NULL REFERENCES knowledge.fee_schedule_rows(fee_row_id) ON DELETE CASCADE,
  component_code TEXT NOT NULL,
  amount NUMERIC(14,2) NOT NULL CHECK (amount >= 0),
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  payment_frequency TEXT NOT NULL
    CHECK (payment_frequency IN ('one_time', 'annual', 'semester', 'monthly', 'per_term', 'other')),
  refundable BOOLEAN NOT NULL DEFAULT FALSE,
  mandatory BOOLEAN NOT NULL DEFAULT TRUE
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.sanctioned_intake_records (
  fact_id TEXT PRIMARY KEY REFERENCES knowledge.fact_assertions(fact_id) ON DELETE CASCADE,
  sanctioned_intake INTEGER NOT NULL CHECK (sanctioned_intake >= 0),
  approving_authority TEXT NOT NULL,
  approval_reference TEXT,
  CHECK (sanctioned_intake <= 100000)
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.programme_codes (
  fact_id TEXT PRIMARY KEY REFERENCES knowledge.fact_assertions(fact_id) ON DELETE CASCADE,
  code_type TEXT NOT NULL
    CHECK (code_type IN ('institute', 'dte_institute', 'programme', 'dte_programme', 'option', 'aicte', 'university', 'other')),
  code_value TEXT NOT NULL CHECK (BTRIM(code_value) <> ''),
  issuing_authority TEXT NOT NULL,
  code_status TEXT NOT NULL DEFAULT 'current'
    CHECK (code_status IN ('current', 'historical', 'inactive'))
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.document_requirements (
  fact_id TEXT PRIMARY KEY REFERENCES knowledge.fact_assertions(fact_id) ON DELETE CASCADE,
  document_code TEXT NOT NULL,
  document_name TEXT NOT NULL,
  requirement_level TEXT NOT NULL
    CHECK (requirement_level IN ('required', 'conditional', 'optional')),
  original_required BOOLEAN NOT NULL DEFAULT FALSE,
  attested_copy_required BOOLEAN NOT NULL DEFAULT FALSE,
  copy_count INTEGER CHECK (copy_count IS NULL OR copy_count >= 0),
  condition_text TEXT,
  CHECK (requirement_level <> 'conditional' OR NULLIF(BTRIM(condition_text), '') IS NOT NULL)
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.admission_dates (
  fact_id TEXT PRIMARY KEY REFERENCES knowledge.fact_assertions(fact_id) ON DELETE CASCADE,
  event_code TEXT NOT NULL,
  event_name TEXT NOT NULL,
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  is_deadline BOOLEAN NOT NULL DEFAULT FALSE,
  timezone_name TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  round_code TEXT,
  seat_type_code TEXT,
  CHECK (starts_at IS NOT NULL OR ends_at IS NOT NULL),
  CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at >= starts_at)
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.contact_points (
  fact_id TEXT PRIMARY KEY REFERENCES knowledge.fact_assertions(fact_id) ON DELETE CASCADE,
  contact_type TEXT NOT NULL
    CHECK (contact_type IN ('phone', 'email', 'address', 'url', 'office', 'office_hours', 'person', 'other')),
  display_value TEXT NOT NULL CHECK (BTRIM(display_value) <> ''),
  normalized_value TEXT,
  contact_label TEXT NOT NULL,
  purpose_code TEXT,
  is_primary BOOLEAN NOT NULL DEFAULT FALSE
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.hostel_facilities (
  hostel_id TEXT PRIMARY KEY,
  institution_id TEXT NOT NULL REFERENCES knowledge.institutions(institution_id) ON DELETE RESTRICT,
  hostel_name TEXT NOT NULL,
  resident_scope TEXT NOT NULL
    CHECK (resident_scope IN ('all', 'female', 'male', 'other')),
  lifecycle_status TEXT NOT NULL DEFAULT 'current'
    CHECK (lifecycle_status IN ('planned', 'current', 'historical', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (institution_id, hostel_name)
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.hostel_fee_records (
  fact_id TEXT PRIMARY KEY REFERENCES knowledge.fact_assertions(fact_id) ON DELETE CASCADE,
  hostel_id TEXT NOT NULL REFERENCES knowledge.hostel_facilities(hostel_id) ON DELETE RESTRICT,
  fee_type TEXT NOT NULL,
  amount NUMERIC(14,2) NOT NULL CHECK (amount >= 0),
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  payment_frequency TEXT NOT NULL
    CHECK (payment_frequency IN ('one_time', 'annual', 'semester', 'monthly', 'per_term', 'other')),
  refundable BOOLEAN NOT NULL DEFAULT FALSE
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.hostel_capacity_records (
  fact_id TEXT PRIMARY KEY REFERENCES knowledge.fact_assertions(fact_id) ON DELETE CASCADE,
  hostel_id TEXT NOT NULL REFERENCES knowledge.hostel_facilities(hostel_id) ON DELETE RESTRICT,
  capacity INTEGER NOT NULL CHECK (capacity >= 0),
  capacity_type TEXT NOT NULL DEFAULT 'beds'
    CHECK (capacity_type IN ('beds', 'rooms', 'residents', 'other'))
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.hostel_feature_records (
  fact_id TEXT PRIMARY KEY REFERENCES knowledge.fact_assertions(fact_id) ON DELETE CASCADE,
  hostel_id TEXT NOT NULL REFERENCES knowledge.hostel_facilities(hostel_id) ON DELETE RESTRICT,
  feature_code TEXT NOT NULL,
  is_available BOOLEAN NOT NULL,
  detail_text TEXT
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.transport_routes (
  transport_route_id TEXT PRIMARY KEY,
  institution_id TEXT NOT NULL REFERENCES knowledge.institutions(institution_id) ON DELETE RESTRICT,
  route_name TEXT NOT NULL,
  direction_scope TEXT NOT NULL DEFAULT 'both'
    CHECK (direction_scope IN ('inbound', 'outbound', 'both')),
  lifecycle_status TEXT NOT NULL DEFAULT 'current'
    CHECK (lifecycle_status IN ('planned', 'current', 'historical', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (institution_id, route_name)
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.transport_stops (
  transport_stop_id TEXT PRIMARY KEY,
  transport_route_id TEXT NOT NULL REFERENCES knowledge.transport_routes(transport_route_id) ON DELETE CASCADE,
  stop_sequence INTEGER NOT NULL CHECK (stop_sequence > 0),
  stop_name TEXT NOT NULL,
  UNIQUE (transport_route_id, stop_sequence),
  UNIQUE (transport_route_id, stop_name)
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.transport_fare_records (
  fact_id TEXT PRIMARY KEY REFERENCES knowledge.fact_assertions(fact_id) ON DELETE CASCADE,
  transport_route_id TEXT NOT NULL REFERENCES knowledge.transport_routes(transport_route_id) ON DELETE RESTRICT,
  transport_stop_id TEXT REFERENCES knowledge.transport_stops(transport_stop_id) ON DELETE RESTRICT,
  amount NUMERIC(14,2) NOT NULL CHECK (amount >= 0),
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  payment_frequency TEXT NOT NULL
    CHECK (payment_frequency IN ('one_time', 'annual', 'semester', 'monthly', 'per_trip', 'other'))
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.transport_schedule_records (
  fact_id TEXT PRIMARY KEY REFERENCES knowledge.fact_assertions(fact_id) ON DELETE CASCADE,
  transport_route_id TEXT NOT NULL REFERENCES knowledge.transport_routes(transport_route_id) ON DELETE RESTRICT,
  transport_stop_id TEXT REFERENCES knowledge.transport_stops(transport_stop_id) ON DELETE RESTRICT,
  direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  scheduled_time TIME NOT NULL,
  service_days SMALLINT NOT NULL CHECK (service_days BETWEEN 1 AND 127),
  valid_from DATE,
  valid_to DATE,
  CHECK (valid_to IS NULL OR valid_from IS NULL OR valid_to >= valid_from)
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.research_centres (
  research_centre_id TEXT PRIMARY KEY,
  institution_id TEXT NOT NULL REFERENCES knowledge.institutions(institution_id) ON DELETE RESTRICT,
  programme_id TEXT NOT NULL,
  branch_id TEXT,
  centre_name TEXT NOT NULL,
  university_recognition_code TEXT,
  lifecycle_status TEXT NOT NULL DEFAULT 'current'
    CHECK (lifecycle_status IN ('planned', 'current', 'historical', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (programme_id, institution_id)
    REFERENCES knowledge.programmes(programme_id, institution_id) ON DELETE RESTRICT,
  FOREIGN KEY (branch_id, programme_id)
    REFERENCES knowledge.branches(branch_id, programme_id) ON DELETE RESTRICT,
  UNIQUE (institution_id, centre_name)
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.phd_regulations (
  fact_id TEXT PRIMARY KEY REFERENCES knowledge.fact_assertions(fact_id) ON DELETE CASCADE,
  research_centre_id TEXT REFERENCES knowledge.research_centres(research_centre_id) ON DELETE RESTRICT,
  regulation_code TEXT NOT NULL,
  value_kind TEXT NOT NULL
    CHECK (value_kind IN ('percentage', 'number', 'integer', 'duration_months', 'boolean', 'text')),
  percentage_value NUMERIC(5,2) CHECK (percentage_value IS NULL OR (percentage_value >= 0 AND percentage_value <= 100)),
  numeric_value NUMERIC(16,4),
  integer_value INTEGER,
  duration_months INTEGER CHECK (duration_months IS NULL OR duration_months >= 0),
  boolean_value BOOLEAN,
  text_value TEXT,
  unit_code TEXT,
  condition_data JSONB NOT NULL DEFAULT '{}'::JSONB,
  CHECK (num_nonnulls(percentage_value, numeric_value, integer_value, duration_months, boolean_value, text_value) = 1),
  CHECK (
    (value_kind = 'percentage' AND percentage_value IS NOT NULL) OR
    (value_kind = 'number' AND numeric_value IS NOT NULL) OR
    (value_kind = 'integer' AND integer_value IS NOT NULL) OR
    (value_kind = 'duration_months' AND duration_months IS NOT NULL) OR
    (value_kind = 'boolean' AND boolean_value IS NOT NULL) OR
    (value_kind = 'text' AND text_value IS NOT NULL)
  )
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.phd_vacancy_records (
  fact_id TEXT PRIMARY KEY REFERENCES knowledge.fact_assertions(fact_id) ON DELETE CASCADE,
  research_centre_id TEXT NOT NULL REFERENCES knowledge.research_centres(research_centre_id) ON DELETE RESTRICT,
  vacancy_count INTEGER NOT NULL CHECK (vacancy_count >= 0),
  vacancy_as_of DATE NOT NULL,
  vacancy_type TEXT NOT NULL DEFAULT 'research_seat'
    CHECK (vacancy_type IN ('research_seat', 'supervisor_capacity', 'other')),
  CHECK (vacancy_count <= 100000)
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.pet_exam_patterns (
  fact_id TEXT PRIMARY KEY REFERENCES knowledge.fact_assertions(fact_id) ON DELETE CASCADE,
  exam_id TEXT NOT NULL REFERENCES knowledge.entrance_exams(exam_id) ON DELETE RESTRICT,
  total_questions INTEGER CHECK (total_questions IS NULL OR total_questions > 0),
  total_marks NUMERIC(10,2) CHECK (total_marks IS NULL OR total_marks > 0),
  duration_minutes INTEGER CHECK (duration_minutes IS NULL OR duration_minutes > 0),
  qualifying_percentage NUMERIC(5,2)
    CHECK (qualifying_percentage IS NULL OR (qualifying_percentage >= 0 AND qualifying_percentage <= 100)),
  negative_marking BOOLEAN,
  paper_code TEXT,
  CHECK (num_nonnulls(total_questions, total_marks, duration_minutes, qualifying_percentage, negative_marking, paper_code) > 0)
);

-- statement-breakpoint
CREATE TABLE IF NOT EXISTS knowledge.cutoff_records (
  fact_id TEXT PRIMARY KEY REFERENCES knowledge.fact_assertions(fact_id) ON DELETE CASCADE,
  exam_id TEXT NOT NULL REFERENCES knowledge.entrance_exams(exam_id) ON DELETE RESTRICT,
  round_code TEXT NOT NULL,
  seat_type_code TEXT NOT NULL,
  candidature_type_code TEXT NOT NULL,
  quota_code TEXT NOT NULL,
  gender_scope TEXT NOT NULL CHECK (gender_scope IN ('all', 'female', 'male', 'other')),
  home_university_scope TEXT NOT NULL,
  minority_scope TEXT NOT NULL CHECK (minority_scope IN ('all', 'minority', 'non_minority')),
  cutoff_metric TEXT NOT NULL CHECK (cutoff_metric IN ('score', 'percentile', 'rank')),
  opening_value NUMERIC(16,4),
  closing_value NUMERIC(16,4) NOT NULL,
  published_as_of DATE NOT NULL,
  CHECK (opening_value IS NULL OR opening_value >= 0),
  CHECK (closing_value >= 0),
  CHECK (cutoff_metric <> 'percentile' OR (closing_value <= 100 AND (opening_value IS NULL OR opening_value <= 100)))
);

-- statement-breakpoint
CREATE OR REPLACE FUNCTION knowledge.enforce_typed_fact_type()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  actual_fact_type TEXT;
BEGIN
  SELECT fs.fact_type INTO actual_fact_type
  FROM knowledge.fact_assertions fa
  JOIN knowledge.fact_scopes fs ON fs.fact_scope_id = fa.fact_scope_id
  WHERE fa.fact_id = NEW.fact_id;

  IF actual_fact_type IS DISTINCT FROM TG_ARGV[0] THEN
    RAISE EXCEPTION 'typed fact % requires fact_type %, found %', NEW.fact_id, TG_ARGV[0], actual_fact_type;
  END IF;

  RETURN NEW;
END
$$;

-- statement-breakpoint
CREATE OR REPLACE FUNCTION knowledge.enforce_cutoff_scope_dimensions()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  scope_row knowledge.fact_scopes%ROWTYPE;
BEGIN
  SELECT fs.* INTO scope_row
  FROM knowledge.fact_assertions fa
  JOIN knowledge.fact_scopes fs ON fs.fact_scope_id = fa.fact_scope_id
  WHERE fa.fact_id = NEW.fact_id;

  IF scope_row.programme_id IS NULL
     OR scope_row.branch_id IS NULL
     OR scope_row.route_id IS NULL
     OR scope_row.category_id IS NULL THEN
    RAISE EXCEPTION 'cutoff facts require programme, branch, route and category dimensions';
  END IF;

  RETURN NEW;
END
$$;

-- statement-breakpoint
DO $$
DECLARE
  item RECORD;
BEGIN
  FOR item IN
    SELECT * FROM (VALUES
      ('eligibility_rules', 'eligibility_rule'),
      ('entrance_exam_requirements', 'entrance_exam_requirement'),
      ('fee_components', 'fee_component'),
      ('sanctioned_intake_records', 'sanctioned_intake'),
      ('programme_codes', 'programme_code'),
      ('document_requirements', 'required_document'),
      ('admission_dates', 'admission_date'),
      ('contact_points', 'contact_point'),
      ('hostel_fee_records', 'hostel_fee'),
      ('hostel_capacity_records', 'hostel_capacity'),
      ('hostel_feature_records', 'hostel_feature'),
      ('transport_fare_records', 'transport_fare'),
      ('transport_schedule_records', 'transport_schedule'),
      ('phd_regulations', 'phd_regulation'),
      ('phd_vacancy_records', 'phd_vacancy'),
      ('pet_exam_patterns', 'pet_exam_pattern'),
      ('cutoff_records', 'cutoff')
    ) AS typed_table(table_name, fact_type)
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS typed_fact_type_guard ON knowledge.%I', item.table_name);
    EXECUTE format(
      'CREATE TRIGGER typed_fact_type_guard BEFORE INSERT OR UPDATE ON knowledge.%I FOR EACH ROW EXECUTE FUNCTION knowledge.enforce_typed_fact_type(%L)',
      item.table_name,
      item.fact_type
    );
  END LOOP;
END
$$;

-- statement-breakpoint
DROP TRIGGER IF EXISTS cutoff_scope_dimensions_guard ON knowledge.cutoff_records;

-- statement-breakpoint
CREATE TRIGGER cutoff_scope_dimensions_guard
BEFORE INSERT OR UPDATE ON knowledge.cutoff_records
FOR EACH ROW EXECUTE FUNCTION knowledge.enforce_cutoff_scope_dimensions();

-- statement-breakpoint
CREATE OR REPLACE VIEW knowledge.public_typed_facts
WITH (security_barrier = true)
AS
SELECT
  pfa.*,
  CASE pfa.fact_type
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
