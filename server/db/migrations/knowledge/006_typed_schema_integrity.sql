DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'source_authority_rules_programme_institution_fk') THEN
    ALTER TABLE knowledge.source_authority_rules
      ADD CONSTRAINT source_authority_rules_programme_institution_fk
      FOREIGN KEY (programme_id, institution_id)
      REFERENCES knowledge.programmes(programme_id, institution_id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'source_authority_rules_branch_programme_fk') THEN
    ALTER TABLE knowledge.source_authority_rules
      ADD CONSTRAINT source_authority_rules_branch_programme_fk
      FOREIGN KEY (branch_id, programme_id)
      REFERENCES knowledge.branches(branch_id, programme_id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'source_authority_rules_programme_route_fk') THEN
    ALTER TABLE knowledge.source_authority_rules
      ADD CONSTRAINT source_authority_rules_programme_route_fk
      FOREIGN KEY (programme_id, route_id)
      REFERENCES knowledge.programme_routes(programme_id, route_id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'source_authority_rules_dimension_chain_check') THEN
    ALTER TABLE knowledge.source_authority_rules
      ADD CONSTRAINT source_authority_rules_dimension_chain_check
      CHECK (
        (programme_id IS NULL OR institution_id IS NOT NULL)
        AND (branch_id IS NULL OR programme_id IS NOT NULL)
        AND (route_id IS NULL OR programme_id IS NOT NULL)
      );
  END IF;
END
$$;

-- statement-breakpoint
CREATE OR REPLACE FUNCTION knowledge.enforce_verified_fact_evidence()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  typed_relation REGCLASS;
  typed_value_exists BOOLEAN;
BEGIN
  IF NEW.verification_status <> 'verified' THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM knowledge.fact_evidence fe
    WHERE fe.fact_id = NEW.fact_id
      AND fe.evidence_status = 'verified'
  ) THEN
    RAISE EXCEPTION 'a verified fact requires at least one verified evidence record';
  END IF;

  SELECT TO_REGCLASS(ft.storage_relation)
    INTO typed_relation
  FROM knowledge.fact_scopes fs
  JOIN knowledge.fact_types ft ON ft.fact_type = fs.fact_type
  WHERE fs.fact_scope_id = NEW.fact_scope_id;

  IF typed_relation IS NULL THEN
    RAISE EXCEPTION 'verified fact type has no valid typed storage relation';
  END IF;

  EXECUTE FORMAT('SELECT EXISTS (SELECT 1 FROM %s WHERE fact_id = $1)', typed_relation)
    INTO typed_value_exists
    USING NEW.fact_id;

  IF NOT typed_value_exists THEN
    RAISE EXCEPTION 'a verified fact requires its typed value record';
  END IF;

  RETURN NEW;
END
$$;

-- statement-breakpoint
CREATE OR REPLACE FUNCTION knowledge.enforce_conflict_resolution_scope()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  resolved_scope TEXT;
BEGIN
  IF NEW.conflict_state <> 'resolved' THEN
    RETURN NEW;
  END IF;

  SELECT fact_scope_id INTO resolved_scope
  FROM knowledge.fact_assertions
  WHERE fact_id = NEW.resolved_fact_id;

  IF resolved_scope IS DISTINCT FROM NEW.fact_scope_id THEN
    RAISE EXCEPTION 'a conflict can only be resolved by a fact in the same scope';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM knowledge.fact_conflict_members
    WHERE conflict_group_id = NEW.conflict_group_id
      AND fact_id = NEW.resolved_fact_id
  ) THEN
    RAISE EXCEPTION 'the resolving fact must be a member of the conflict';
  END IF;

  RETURN NEW;
END
$$;

-- statement-breakpoint
DROP TRIGGER IF EXISTS fact_conflict_resolution_scope_guard ON knowledge.fact_conflict_groups;

-- statement-breakpoint
CREATE TRIGGER fact_conflict_resolution_scope_guard
BEFORE INSERT OR UPDATE OF conflict_state, resolved_fact_id, resolved_at
ON knowledge.fact_conflict_groups
FOR EACH ROW EXECUTE FUNCTION knowledge.enforce_conflict_resolution_scope();

-- statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transport_stops_route_identity_key') THEN
    ALTER TABLE knowledge.transport_stops
      ADD CONSTRAINT transport_stops_route_identity_key
      UNIQUE (transport_stop_id, transport_route_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transport_fare_stop_route_fk') THEN
    ALTER TABLE knowledge.transport_fare_records
      ADD CONSTRAINT transport_fare_stop_route_fk
      FOREIGN KEY (transport_stop_id, transport_route_id)
      REFERENCES knowledge.transport_stops(transport_stop_id, transport_route_id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transport_schedule_stop_route_fk') THEN
    ALTER TABLE knowledge.transport_schedule_records
      ADD CONSTRAINT transport_schedule_stop_route_fk
      FOREIGN KEY (transport_stop_id, transport_route_id)
      REFERENCES knowledge.transport_stops(transport_stop_id, transport_route_id) ON DELETE RESTRICT;
  END IF;
END
$$;

-- statement-breakpoint
CREATE OR REPLACE FUNCTION knowledge.enforce_fee_component_scope()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  scope_row knowledge.fact_scopes%ROWTYPE;
  schedule_row RECORD;
BEGIN
  SELECT fs.* INTO scope_row
  FROM knowledge.fact_assertions fa
  JOIN knowledge.fact_scopes fs ON fs.fact_scope_id = fa.fact_scope_id
  WHERE fa.fact_id = NEW.fact_id;

  SELECT
    fsch.academic_year,
    fsch.institution_id,
    fsch.programme_id,
    fsch.branch_id,
    fsch.route_id,
    fsch.currency_code,
    fsr.category_id,
    fsr.gender_scope,
    fsr.domicile_scope,
    fsr.minority_scope
  INTO schedule_row
  FROM knowledge.fee_schedule_rows fsr
  JOIN knowledge.fee_schedules fsch ON fsch.fee_schedule_id = fsr.fee_schedule_id
  WHERE fsr.fee_row_id = NEW.fee_row_id;

  IF scope_row.academic_year IS DISTINCT FROM schedule_row.academic_year
     OR scope_row.institution_id IS DISTINCT FROM schedule_row.institution_id
     OR scope_row.programme_id IS DISTINCT FROM schedule_row.programme_id
     OR scope_row.branch_id IS DISTINCT FROM schedule_row.branch_id
     OR scope_row.route_id IS DISTINCT FROM schedule_row.route_id
     OR scope_row.category_id IS DISTINCT FROM schedule_row.category_id
     OR scope_row.gender_scope IS DISTINCT FROM schedule_row.gender_scope
     OR scope_row.domicile_scope IS DISTINCT FROM schedule_row.domicile_scope
     OR scope_row.minority_scope IS DISTINCT FROM schedule_row.minority_scope THEN
    RAISE EXCEPTION 'fee component dimensions must match its fee schedule row and fact scope';
  END IF;

  IF NEW.currency_code IS DISTINCT FROM schedule_row.currency_code THEN
    RAISE EXCEPTION 'fee component currency must match its fee schedule';
  END IF;

  RETURN NEW;
END
$$;

-- statement-breakpoint
DROP TRIGGER IF EXISTS fee_component_scope_guard ON knowledge.fee_components;

-- statement-breakpoint
CREATE TRIGGER fee_component_scope_guard
BEFORE INSERT OR UPDATE ON knowledge.fee_components
FOR EACH ROW EXECUTE FUNCTION knowledge.enforce_fee_component_scope();
