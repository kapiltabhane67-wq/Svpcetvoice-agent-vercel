import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';

const coreMigrationUrl = new URL(
  '../../server/db/migrations/knowledge/004_typed_knowledge_core.sql',
  import.meta.url
);
const typedMigrationUrl = new URL(
  '../../server/db/migrations/knowledge/005_typed_admissions_facts.sql',
  import.meta.url
);
const integrityMigrationUrl = new URL(
  '../../server/db/migrations/knowledge/006_typed_schema_integrity.sql',
  import.meta.url
);

test('typed knowledge core preserves required result states and future academic years', async () => {
  const sql = await fs.readFile(coreMigrationUrl, 'utf8');

  for (const status of [
    'ok',
    'needs_clarification',
    'not_found',
    'historical_only',
    'low_confidence',
    'conflict',
    'service_unavailable',
    'restricted'
  ]) {
    assert.match(sql, new RegExp(`'${status}'`));
  }

  assert.match(sql, /knowledge\.academic_years/);
  assert.match(sql, /academic_year ~ '\^\\d\{4\}-\\d\{2\}\$'/);
  assert.doesNotMatch(sql, /academic_year TEXT[^;]+DEFAULT '2026-27'/s);
});

test('logical fact scope, assertions, evidence and conflicts are separate records', async () => {
  const sql = await fs.readFile(coreMigrationUrl, 'utf8');

  assert.match(sql, /knowledge\.fact_scopes/);
  assert.match(sql, /fact_scopes_unique_dimensions/);
  assert.match(sql, /COALESCE\(branch_id, '\*'\)/);
  assert.match(sql, /knowledge\.fact_assertions/);
  assert.match(sql, /fact_assertions_no_duplicate_value/);
  assert.match(sql, /knowledge\.fact_evidence/);
  assert.match(sql, /UNIQUE \(fact_id, source_version_id, locator_key, evidence_role\)/);
  assert.match(sql, /knowledge\.fact_conflict_groups/);
  assert.match(sql, /knowledge\.fact_conflict_members/);
  assert.match(sql, /conflict_state IN \('open', 'resolved', 'historical_only', 'dismissed'\)/);
});

test('authority is field-, topic-, year- and scope-aware and ties remain conflicts', async () => {
  const sql = await fs.readFile(coreMigrationUrl, 'utf8');

  assert.match(sql, /topic_key/);
  assert.match(sql, /field_key/);
  assert.match(sql, /academic_year/);
  assert.match(sql, /programme_id/);
  assert.match(sql, /branch_id/);
  assert.match(sql, /route_id/);
  assert.match(sql, /tie_behavior IN \('conflict', 'manual_review'\)/);
  assert.match(sql, /knowledge\.fact_authority_assessments/);
});

test('public and restricted knowledge paths are guarded by database constraints and views', async () => {
  const sql = await fs.readFile(coreMigrationUrl, 'utf8');

  assert.match(sql, /enforce_fact_scope_access/);
  assert.match(sql, /enforce_fact_evidence_access/);
  assert.match(sql, /enforce_verified_fact_evidence/);
  assert.match(sql, /knowledge\.public_fact_assertions/);
  assert.match(sql, /knowledge\.public_fact_evidence/);
  assert.match(sql, /restricted PII evidence cannot support a public fact/);
});

test('all approved Stage-3 domains have typed storage', async () => {
  const sql = await fs.readFile(typedMigrationUrl, 'utf8');
  const requiredRelations = [
    'eligibility_rules',
    'entrance_exam_requirements',
    'fee_schedules',
    'fee_schedule_rows',
    'fee_components',
    'sanctioned_intake_records',
    'programme_codes',
    'document_requirements',
    'admission_dates',
    'contact_points',
    'hostel_facilities',
    'hostel_fee_records',
    'hostel_capacity_records',
    'hostel_feature_records',
    'transport_routes',
    'transport_stops',
    'transport_fare_records',
    'transport_schedule_records',
    'research_centres',
    'phd_regulations',
    'phd_vacancy_records',
    'pet_exam_patterns',
    'cutoff_records'
  ];

  for (const relation of requiredRelations) {
    assert.match(sql, new RegExp(`knowledge\\.${relation}`));
  }
});

test('critical values use constrained money, percentage, date and code types', async () => {
  const sql = await fs.readFile(typedMigrationUrl, 'utf8');

  assert.match(sql, /amount NUMERIC\(14,2\) NOT NULL CHECK \(amount >= 0\)/);
  assert.match(sql, /percentage_value NUMERIC\(5,2\)/);
  assert.match(sql, /starts_at TIMESTAMPTZ/);
  assert.match(sql, /published_as_of DATE NOT NULL/);
  assert.match(sql, /currency_code CHAR\(3\)/);
  assert.match(sql, /code_value TEXT NOT NULL CHECK \(BTRIM\(code_value\) <> ''\)/);
});

test('cutoff storage requires all safety dimensions and typed facts cannot cross types', async () => {
  const sql = await fs.readFile(typedMigrationUrl, 'utf8');

  assert.match(sql, /cutoff facts require programme, branch, route and category dimensions/);
  assert.match(sql, /round_code TEXT NOT NULL/);
  assert.match(sql, /seat_type_code TEXT NOT NULL/);
  assert.match(sql, /candidature_type_code TEXT NOT NULL/);
  assert.match(sql, /quota_code TEXT NOT NULL/);
  assert.match(sql, /enforce_typed_fact_type/);
});

test('Stage 3 does not add answers, embeddings, RAG or runtime endpoints', async () => {
  const sql = `${await fs.readFile(coreMigrationUrl, 'utf8')}\n${await fs.readFile(typedMigrationUrl, 'utf8')}\n${await fs.readFile(integrityMigrationUrl, 'utf8')}`;

  assert.doesNotMatch(sql, /canonicalAnswer|canonical_answer/i);
  assert.doesNotMatch(sql, /embedding|rag_chunk|queryKnowledge|\/api\/knowledge\/query/i);
});

test('verified facts, authority scopes, conflict resolutions and fee rows are fully consistent', async () => {
  const sql = await fs.readFile(integrityMigrationUrl, 'utf8');

  assert.match(sql, /a verified fact requires its typed value record/);
  assert.match(sql, /source_authority_rules_programme_institution_fk/);
  assert.match(sql, /source_authority_rules_branch_programme_fk/);
  assert.match(sql, /source_authority_rules_programme_route_fk/);
  assert.match(sql, /the resolving fact must be a member of the conflict/);
  assert.match(sql, /fee component dimensions must match its fee schedule row and fact scope/);
  assert.match(sql, /fee component currency must match its fee schedule/);
});
