import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { getKnowledgeDatabase } from '../db/knowledge.js';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const serverDirectory = path.join(scriptDirectory, '..');
dotenv.config({ path: path.join(serverDirectory, '.env') });

const prefix = '__stage3_validation__';
const id = (name) => `${prefix}${name}`;
const hash = (value) => crypto.createHash('sha256').update(`${prefix}:${value}`).digest('hex');

function rowsFrom(result) {
  return Array.isArray(result) ? result : (result?.rows || []);
}

async function expectRejected(work) {
  try {
    await work();
    return false;
  } catch (_error) {
    return true;
  }
}

async function localMigrationChecksums() {
  const directory = path.join(serverDirectory, 'db', 'migrations', 'knowledge');
  const files = (await fs.readdir(directory))
    .filter((name) => /^\d{3}_.+\.sql$/.test(name) && !name.startsWith('000_'))
    .sort();
  return Promise.all(files.map(async (name) => ({
    version: name.split('_', 1)[0],
    name,
    checksum: crypto.createHash('sha256').update(await fs.readFile(path.join(directory, name), 'utf8')).digest('hex')
  })));
}

async function cleanup(database) {
  await database.query(
    `UPDATE knowledge.fact_assertions
     SET verification_status = 'candidate_unverified', public_retrieval = FALSE, conflict_status = 'none'
     WHERE fact_id LIKE $1`,
    [`${prefix}%`]
  );
  await database.query(
    `UPDATE knowledge.fact_evidence SET public_retrieval = FALSE WHERE fact_id LIKE $1`,
    [`${prefix}%`]
  );
  await database.query(
    `DELETE FROM knowledge.fact_conflict_members
     WHERE conflict_group_id LIKE $1 OR fact_id LIKE $1`,
    [`${prefix}%`]
  );
  await database.query('DELETE FROM knowledge.fact_conflict_groups WHERE conflict_group_id LIKE $1', [`${prefix}%`]);
  await database.query('DELETE FROM knowledge.fact_authority_assessments WHERE authority_assessment_id LIKE $1', [`${prefix}%`]);
  await database.query('DELETE FROM knowledge.fact_evidence WHERE fact_evidence_id LIKE $1', [`${prefix}%`]);
  await database.query('DELETE FROM knowledge.fact_assertions WHERE fact_id LIKE $1', [`${prefix}%`]);
  await database.query('DELETE FROM knowledge.fact_scopes WHERE fact_scope_id LIKE $1', [`${prefix}%`]);
  await database.query('DELETE FROM knowledge.fee_schedule_rows WHERE fee_row_id LIKE $1', [`${prefix}%`]);
  await database.query('DELETE FROM knowledge.fee_schedules WHERE fee_schedule_id LIKE $1', [`${prefix}%`]);
  await database.query(
    'DELETE FROM knowledge.source_authority_rules WHERE source_id IN ($1, $2, $3)',
    [id('source-a'), id('source-b'), id('source-restricted')]
  );
  await database.query('DELETE FROM knowledge.source_versions WHERE version_id LIKE $1', [`${prefix}%`]);
  await database.query('DELETE FROM knowledge.sources WHERE source_id LIKE $1', [`${prefix}%`]);
  await database.query(
    'DELETE FROM knowledge.content_objects WHERE content_hash_sha256 IN ($1, $2, $3)',
    [hash('content-a'), hash('content-b'), hash('content-restricted')]
  );
  await database.query('DELETE FROM knowledge.entrance_exams WHERE exam_id = $1', [id('exam')]);
  await database.query('DELETE FROM knowledge.programme_routes WHERE programme_id = $1', [id('programme')]);
  await database.query('DELETE FROM knowledge.admission_routes WHERE route_id = $1', [id('route')]);
  await database.query('DELETE FROM knowledge.branches WHERE branch_id = $1', [id('branch')]);
  await database.query('DELETE FROM knowledge.programmes WHERE programme_id = $1', [id('programme')]);
  await database.query('DELETE FROM knowledge.applicant_categories WHERE category_id = $1', [id('category')]);
  await database.query('DELETE FROM knowledge.institutions WHERE institution_id = $1', [id('institution')]);
}

async function main() {
  const database = getKnowledgeDatabase();
  const expectedMigrations = await localMigrationChecksums();
  const requiredTables = [
    'academic_years', 'institutions', 'programmes', 'branches', 'admission_routes',
    'programme_routes', 'applicant_categories', 'entrance_exams', 'knowledge_result_statuses',
    'fact_types', 'fact_scopes', 'fact_assertions', 'fact_evidence',
    'fact_authority_assessments', 'fact_conflict_groups', 'fact_conflict_members',
    'eligibility_rules', 'entrance_exam_requirements', 'fee_schedules', 'fee_schedule_rows',
    'fee_components', 'sanctioned_intake_records', 'programme_codes', 'document_requirements',
    'admission_dates', 'contact_points', 'hostel_facilities', 'hostel_fee_records',
    'hostel_capacity_records', 'hostel_feature_records', 'transport_routes', 'transport_stops',
    'transport_fare_records', 'transport_schedule_records', 'research_centres', 'phd_regulations',
    'phd_vacancy_records', 'pet_exam_patterns', 'cutoff_records'
  ];
  const requiredViews = ['public_fact_assertions', 'public_fact_evidence', 'public_typed_facts'];
  const requiredStatuses = [
    'ok', 'needs_clarification', 'not_found', 'historical_only', 'low_confidence',
    'conflict', 'service_unavailable', 'restricted'
  ];

  const [migrationRows, tableRows, viewRows, statusRows, settingRows, triggerRows, extensionRows] = await Promise.all([
    database.query('SELECT version, name, checksum_sha256 FROM knowledge.schema_migrations ORDER BY version'),
    database.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'knowledge' AND table_type = 'BASE TABLE'"),
    database.query("SELECT table_name FROM information_schema.views WHERE table_schema = 'knowledge'"),
    database.query('SELECT result_status FROM knowledge.knowledge_result_statuses ORDER BY result_status'),
    database.query("SELECT key, value FROM knowledge.settings WHERE key IN ('active_academic_year', 'embedding_model')"),
    database.query("SELECT trigger_name FROM information_schema.triggers WHERE trigger_schema = 'knowledge'"),
    database.query("SELECT extname, extversion FROM pg_extension WHERE extname = 'vector'")
  ]);

  const migrationMap = new Map(rowsFrom(migrationRows).map((row) => [String(row.version), row]));
  const migrationChecks = expectedMigrations.map((migration) => ({
    version: migration.version,
    registered: migrationMap.has(migration.version),
    checksumMatches: migrationMap.get(migration.version)?.checksum_sha256 === migration.checksum
  }));
  const tables = new Set(rowsFrom(tableRows).map(({ table_name }) => table_name));
  const views = new Set(rowsFrom(viewRows).map(({ table_name }) => table_name));
  const statuses = new Set(rowsFrom(statusRows).map(({ result_status }) => result_status));
  const settings = Object.fromEntries(rowsFrom(settingRows).map(({ key, value }) => [key, value]));
  const triggers = new Set(rowsFrom(triggerRows).map(({ trigger_name }) => trigger_name));

  const checks = {};
  let observed = {};
  await cleanup(database);
  try {
    checks.invalidAcademicYearRejected = await expectRejected(() => database.query(
      `INSERT INTO knowledge.academic_years (academic_year) VALUES ('2026-29')`
    ));

    await database.query(
      `INSERT INTO knowledge.institutions (institution_id, official_name, short_name)
       VALUES ($1, 'Stage 3 Validation Institute', 'S3VI')`,
      [id('institution')]
    );
    await database.query(
      `INSERT INTO knowledge.programmes
        (programme_id, institution_id, canonical_name, award_level, programme_family)
       VALUES ($1, $2, 'Stage 3 Validation Programme', 'undergraduate', 'validation')`,
      [id('programme'), id('institution')]
    );
    await database.query(
      `INSERT INTO knowledge.branches (branch_id, programme_id, canonical_name)
       VALUES ($1, $2, 'Stage 3 Validation Branch')`,
      [id('branch'), id('programme')]
    );
    await database.query(
      `INSERT INTO knowledge.admission_routes (route_id, canonical_name, route_kind)
       VALUES ($1, 'Stage 3 Validation Route', 'first_year')`,
      [id('route')]
    );
    await database.query(
      'INSERT INTO knowledge.programme_routes (programme_id, route_id) VALUES ($1, $2)',
      [id('programme'), id('route')]
    );
    await database.query(
      `INSERT INTO knowledge.applicant_categories (category_id, canonical_name)
       VALUES ($1, 'Stage 3 Validation Category')`,
      [id('category')]
    );
    await database.query(
      `INSERT INTO knowledge.entrance_exams (exam_id, canonical_name)
       VALUES ($1, 'Stage 3 Validation Exam')`,
      [id('exam')]
    );

    for (const contentName of ['content-a', 'content-b', 'content-restricted']) {
      await database.query(
        `INSERT INTO knowledge.content_objects (content_hash_sha256, mime_type)
         VALUES ($1, 'application/pdf')`,
        [hash(contentName)]
      );
    }
    await database.query(
      `INSERT INTO knowledge.sources
        (source_id, canonical_uri, title, source_type, authority_group, access_class, public_retrieval)
       VALUES
        ($1, 'validation://stage3/source-a', 'Stage 3 source A', 'validation', 'validation', 'public', TRUE),
        ($2, 'validation://stage3/source-b', 'Stage 3 source B', 'validation', 'validation', 'public', TRUE),
        ($3, 'validation://stage3/restricted', 'Stage 3 restricted source', 'validation', 'validation', 'restricted_pii', FALSE)`,
      [id('source-a'), id('source-b'), id('source-restricted')]
    );
    await database.query(
      `INSERT INTO knowledge.source_versions
        (version_id, source_id, version_key, content_hash_sha256, academic_year, status, is_active)
       VALUES
        ($1, $2, 'stage3-a', $3, '2026-27', 'current', TRUE),
        ($4, $5, 'stage3-b', $6, '2026-27', 'current', TRUE),
        ($7, $8, 'stage3-restricted', $9, '2026-27', 'current', TRUE)`,
      [
        id('version-a'), id('source-a'), hash('content-a'),
        id('version-b'), id('source-b'), hash('content-b'),
        id('version-restricted'), id('source-restricted'), hash('content-restricted')
      ]
    );

    const intakeScopeParams = [
      id('scope-intake'), hash('scope-intake'), 'sanctioned_intake', 'intake', 'sanctioned_intake',
      '2026-27', id('institution'), id('programme'), id('branch'), id('route'), id('category')
    ];
    await database.query(
      `INSERT INTO knowledge.fact_scopes
        (fact_scope_id, scope_fingerprint, fact_type, topic_key, field_key, academic_year,
         institution_id, programme_id, branch_id, route_id, category_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      intakeScopeParams
    );
    checks.duplicateScopeRejected = await expectRejected(() => database.query(
      `INSERT INTO knowledge.fact_scopes
        (fact_scope_id, scope_fingerprint, fact_type, topic_key, field_key, academic_year,
         institution_id, programme_id, branch_id, route_id, category_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [id('scope-intake-duplicate'), hash('scope-intake-duplicate'), ...intakeScopeParams.slice(2)]
    ));

    await database.query(
      `INSERT INTO knowledge.fact_assertions
        (fact_id, fact_scope_id, value_fingerprint, record_status)
       VALUES
        ($1, $2, $3, 'current'),
        ($4, $2, $5, 'current'),
        ($6, $2, $7, 'historical')`,
      [
        id('fact-intake-a'), id('scope-intake'), hash('intake-120'),
        id('fact-intake-b'), hash('intake-180'),
        id('fact-intake-historical'), hash('intake-100')
      ]
    );
    await database.query(
      `INSERT INTO knowledge.sanctioned_intake_records (fact_id, sanctioned_intake, approving_authority)
       VALUES
        ($1, 120, 'Validation Authority A'),
        ($2, 180, 'Validation Authority B'),
        ($3, 100, 'Historical Validation Authority')`,
      [id('fact-intake-a'), id('fact-intake-b'), id('fact-intake-historical')]
    );
    checks.duplicateAssertionRejected = await expectRejected(() => database.query(
      `INSERT INTO knowledge.fact_assertions (fact_id, fact_scope_id, value_fingerprint)
       VALUES ($1, $2, $3)`,
      [id('fact-intake-duplicate'), id('scope-intake'), hash('intake-120')]
    ));
    checks.verifiedWithoutEvidenceRejected = await expectRejected(() => database.query(
      `INSERT INTO knowledge.fact_assertions
        (fact_id, fact_scope_id, value_fingerprint, verification_status)
       VALUES ($1, $2, $3, 'verified')`,
      [id('fact-no-evidence'), id('scope-intake'), hash('no-evidence')]
    ));

    await database.query(
      `INSERT INTO knowledge.fact_evidence
        (fact_evidence_id, fact_id, source_version_id, evidence_role, evidence_status,
         locator_key, page_number, access_class)
       VALUES
        ($1, $2, $3, 'primary', 'verified', 'page:1:row:a', 1, 'public'),
        ($4, $2, $5, 'supporting', 'verified', 'page:2:row:a', 2, 'public'),
        ($6, $7, $5, 'primary', 'verified', 'page:3:row:b', 3, 'public')`,
      [
        id('evidence-a-primary'), id('fact-intake-a'), id('version-a'),
        id('evidence-a-supporting'), id('version-b'),
        id('evidence-b-primary'), id('fact-intake-b')
      ]
    );
    checks.badEvidenceVersionRejected = await expectRejected(() => database.query(
      `INSERT INTO knowledge.fact_evidence
        (fact_evidence_id, fact_id, source_version_id, locator_key)
       VALUES ($1, $2, $3, 'missing')`,
      [id('evidence-bad-version'), id('fact-intake-a'), id('missing-version')]
    ));
    await database.query(
      `UPDATE knowledge.fact_assertions
       SET verification_status = 'verified', public_retrieval = TRUE
       WHERE fact_id IN ($1, $2)`,
      [id('fact-intake-a'), id('fact-intake-b')]
    );
    await database.query(
      `UPDATE knowledge.fact_evidence SET public_retrieval = TRUE
       WHERE fact_evidence_id IN ($1, $2, $3)`,
      [id('evidence-a-primary'), id('evidence-a-supporting'), id('evidence-b-primary')]
    );

    const authorityA = rowsFrom(await database.query(
      `INSERT INTO knowledge.source_authority_rules
        (topic_key, field_key, academic_year, authority_group, source_id, priority,
         institution_id, programme_id, branch_id, route_id, tie_behavior)
       VALUES ('intake', 'sanctioned_intake', '2026-27', 'validation', $1, 10,
               $2, $3, $4, $5, 'conflict')
       RETURNING authority_rule_id`,
      [id('source-a'), id('institution'), id('programme'), id('branch'), id('route')]
    ))[0].authority_rule_id;
    const authorityB = rowsFrom(await database.query(
      `INSERT INTO knowledge.source_authority_rules
        (topic_key, field_key, academic_year, authority_group, source_id, priority,
         institution_id, programme_id, branch_id, route_id, tie_behavior)
       VALUES ('intake', 'sanctioned_intake', '2026-27', 'validation', $1, 10,
               $2, $3, $4, $5, 'conflict')
       RETURNING authority_rule_id`,
      [id('source-b'), id('institution'), id('programme'), id('branch'), id('route')]
    ))[0].authority_rule_id;
    await database.query(
      `INSERT INTO knowledge.fact_authority_assessments
        (authority_assessment_id, fact_id, source_version_id, authority_rule_id,
         priority_snapshot, assessment_outcome, is_controlling, assessor_version)
       VALUES
        ($1, $2, $3, $4, 10, 'tied', TRUE, 'stage3-validation'),
        ($5, $6, $7, $8, 10, 'tied', TRUE, 'stage3-validation')`,
      [
        id('authority-assessment-a'), id('fact-intake-a'), id('version-a'), authorityA,
        id('authority-assessment-b'), id('fact-intake-b'), id('version-b'), authorityB
      ]
    );
    await database.query(
      `INSERT INTO knowledge.fact_conflict_groups
        (conflict_group_id, fact_scope_id, conflict_state, conflict_reason)
       VALUES ($1, $2, 'open', 'Equal-priority current authoritative sources disagree.')`,
      [id('conflict'), id('scope-intake')]
    );
    await database.query(
      `INSERT INTO knowledge.fact_conflict_members (conflict_group_id, fact_id)
       VALUES ($1, $2), ($1, $3)`,
      [id('conflict'), id('fact-intake-a'), id('fact-intake-b')]
    );

    await database.query(
      `INSERT INTO knowledge.fact_scopes
        (fact_scope_id, scope_fingerprint, fact_type, topic_key, field_key, academic_year,
         institution_id, programme_id, route_id)
       VALUES ($1,$2,'eligibility_rule','eligibility','minimum_percentage','2026-27',$3,$4,$5)`,
      [id('scope-eligibility'), hash('scope-eligibility'), id('institution'), id('programme'), id('route')]
    );
    await database.query(
      `INSERT INTO knowledge.fact_assertions (fact_id, fact_scope_id, value_fingerprint)
       VALUES ($1,$2,$3)`,
      [id('fact-eligibility'), id('scope-eligibility'), hash('eligibility-invalid')]
    );
    checks.invalidPercentageRejected = await expectRejected(() => database.query(
      `INSERT INTO knowledge.eligibility_rules
        (fact_id, criterion_code, value_kind, comparison_operator, percentage_value)
       VALUES ($1, 'minimum_marks', 'percentage', 'gte', 101)`,
      [id('fact-eligibility')]
    ));

    await database.query(
      `INSERT INTO knowledge.fee_schedules
        (fee_schedule_id, academic_year, institution_id, programme_id, route_id, schedule_name, currency_code)
       VALUES ($1, '2026-27', $2, $3, $4, 'Validation Fee Schedule', 'INR')`,
      [id('fee-schedule'), id('institution'), id('programme'), id('route')]
    );
    await database.query(
      `INSERT INTO knowledge.fee_schedule_rows
        (fee_row_id, fee_schedule_id, category_id, row_label)
       VALUES ($1, $2, $3, 'Validation Category Row')`,
      [id('fee-row'), id('fee-schedule'), id('category')]
    );
    await database.query(
      `INSERT INTO knowledge.fact_scopes
        (fact_scope_id, scope_fingerprint, fact_type, topic_key, field_key, academic_year,
         institution_id, programme_id, route_id, category_id)
       VALUES ($1,$2,'fee_component','fees','tuition','2026-27',$3,$4,$5,$6)`,
      [id('scope-fee'), hash('scope-fee'), id('institution'), id('programme'), id('route'), id('category')]
    );
    await database.query(
      `INSERT INTO knowledge.fact_assertions (fact_id, fact_scope_id, value_fingerprint)
       VALUES ($1,$2,$3)`,
      [id('fact-fee'), id('scope-fee'), hash('fee-negative')]
    );
    checks.negativeMoneyRejected = await expectRejected(() => database.query(
      `INSERT INTO knowledge.fee_components
        (fact_id, fee_row_id, component_code, amount, currency_code, payment_frequency)
       VALUES ($1,$2,'tuition',-1,'INR','annual')`,
      [id('fact-fee'), id('fee-row')]
    ));
    checks.feeCurrencyMismatchRejected = await expectRejected(() => database.query(
      `INSERT INTO knowledge.fee_components
        (fact_id, fee_row_id, component_code, amount, currency_code, payment_frequency)
       VALUES ($1,$2,'tuition',1,'USD','annual')`,
      [id('fact-fee'), id('fee-row')]
    ));
    checks.crossTypeInsertRejected = await expectRejected(() => database.query(
      `INSERT INTO knowledge.sanctioned_intake_records
        (fact_id, sanctioned_intake, approving_authority)
       VALUES ($1, 1, 'Wrong Type')`,
      [id('fact-fee')]
    ));
    await database.query(
      `INSERT INTO knowledge.fact_evidence
        (fact_evidence_id, fact_id, source_version_id, evidence_status, locator_key)
       VALUES ($1,$2,$3,'verified','fee:no-typed-value')`,
      [id('evidence-fee'), id('fact-fee'), id('version-a')]
    );
    checks.verifiedWithoutTypedValueRejected = await expectRejected(() => database.query(
      `UPDATE knowledge.fact_assertions
       SET verification_status = 'verified'
       WHERE fact_id = $1`,
      [id('fact-fee')]
    ));
    checks.crossScopeConflictResolutionRejected = await expectRejected(() => database.query(
      `UPDATE knowledge.fact_conflict_groups
       SET conflict_state = 'resolved', resolved_fact_id = $2, resolved_at = NOW()
       WHERE conflict_group_id = $1`,
      [id('conflict'), id('fact-fee')]
    ));

    await database.query(
      `INSERT INTO knowledge.fact_scopes
        (fact_scope_id, scope_fingerprint, fact_type, topic_key, field_key, academic_year,
         institution_id, programme_id, route_id)
       VALUES ($1,$2,'cutoff','cutoff','closing_value','2026-27',$3,$4,$5)`,
      [id('scope-cutoff'), hash('scope-cutoff'), id('institution'), id('programme'), id('route')]
    );
    await database.query(
      `INSERT INTO knowledge.fact_assertions (fact_id, fact_scope_id, value_fingerprint)
       VALUES ($1,$2,$3)`,
      [id('fact-cutoff'), id('scope-cutoff'), hash('cutoff')]
    );
    checks.incompleteCutoffRejected = await expectRejected(() => database.query(
      `INSERT INTO knowledge.cutoff_records
        (fact_id, exam_id, round_code, seat_type_code, candidature_type_code, quota_code,
         gender_scope, home_university_scope, minority_scope, cutoff_metric, closing_value, published_as_of)
       VALUES ($1,$2,'1','CAP','STATE','STATE','all','all','all','percentile',90,'2026-01-01')`,
      [id('fact-cutoff'), id('exam')]
    ));

    await database.query(
      `INSERT INTO knowledge.fact_scopes
        (fact_scope_id, scope_fingerprint, fact_type, topic_key, field_key, academic_year,
         institution_id, programme_id, route_id, access_class)
       VALUES ($1,$2,'sanctioned_intake','intake','restricted_validation','2026-27',$3,$4,$5,'restricted_pii')`,
      [id('scope-restricted'), hash('scope-restricted'), id('institution'), id('programme'), id('route')]
    );
    await database.query(
      `INSERT INTO knowledge.fact_assertions
        (fact_id, fact_scope_id, value_fingerprint, access_class)
       VALUES ($1,$2,$3,'restricted_pii')`,
      [id('fact-restricted'), id('scope-restricted'), hash('restricted')]
    );
    await database.query(
      `INSERT INTO knowledge.sanctioned_intake_records (fact_id, sanctioned_intake, approving_authority)
       VALUES ($1, 1, 'Restricted Validation')`,
      [id('fact-restricted')]
    );
    await database.query(
      `INSERT INTO knowledge.fact_evidence
        (fact_evidence_id, fact_id, source_version_id, evidence_status, locator_key, access_class)
       VALUES ($1,$2,$3,'verified','restricted:1','restricted_pii')`,
      [id('evidence-restricted'), id('fact-restricted'), id('version-restricted')]
    );
    checks.restrictedPublicRejected = await expectRejected(() => database.query(
      `UPDATE knowledge.fact_assertions
       SET verification_status = 'verified', access_class = 'public', public_retrieval = TRUE
       WHERE fact_id = $1`,
      [id('fact-restricted')]
    ));
    checks.restrictedEvidenceOnPublicFactRejected = await expectRejected(() => database.query(
      `INSERT INTO knowledge.fact_evidence
        (fact_evidence_id, fact_id, source_version_id, locator_key, access_class)
       VALUES ($1,$2,$3,'restricted-on-public','public')`,
      [id('evidence-restricted-public'), id('fact-intake-a'), id('version-restricted')]
    ));

    observed = rowsFrom(await database.query(
      `SELECT
        (SELECT COUNT(*)::INT FROM knowledge.fact_assertions WHERE fact_id IN ($1,$2) AND verification_status = 'verified') AS verified_facts,
        (SELECT COUNT(*)::INT FROM knowledge.fact_evidence WHERE fact_id = $1) AS evidence_for_one_fact,
        (SELECT COUNT(*)::INT FROM knowledge.public_typed_facts WHERE fact_id IN ($1,$2)) AS public_typed_facts,
        (SELECT COUNT(*)::INT FROM knowledge.fact_conflict_groups WHERE conflict_group_id = $3 AND conflict_state = 'open') AS open_conflicts,
        (SELECT COUNT(*)::INT FROM knowledge.fact_authority_assessments WHERE authority_assessment_id LIKE $4 AND priority_snapshot = 10) AS tied_authority_assessments,
        (SELECT COUNT(*)::INT FROM knowledge.fact_assertions WHERE fact_id = $5 AND record_status = 'historical') AS historical_facts`,
      [id('fact-intake-a'), id('fact-intake-b'), id('conflict'), `${prefix}%`, id('fact-intake-historical')]
    ))[0];
  } finally {
    await cleanup(database);
  }

  const triggerChecks = {
    factScopeAccess: triggers.has('fact_scope_access_guard'),
    evidenceAccess: triggers.has('fact_evidence_access_guard'),
    verifiedEvidence: triggers.has('verified_fact_evidence_guard'),
    conflictScope: triggers.has('fact_conflict_member_scope_guard'),
    conflictResolutionScope: triggers.has('fact_conflict_resolution_scope_guard'),
    cutoffDimensions: triggers.has('cutoff_scope_dimensions_guard'),
    feeComponentScope: triggers.has('fee_component_scope_guard')
  };
  const report = {
    ok: migrationChecks.every(({ registered, checksumMatches }) => registered && checksumMatches)
      && requiredTables.every((table) => tables.has(table))
      && requiredViews.every((view) => views.has(view))
      && requiredStatuses.every((status) => statuses.has(status))
      && settings.active_academic_year === '2026-27'
      && settings.embedding_model === 'gemini-embedding-2'
      && rowsFrom(extensionRows).length === 1
      && Object.values(triggerChecks).every(Boolean)
      && Object.values(checks).every(Boolean)
      && Number(observed.verified_facts) === 2
      && Number(observed.evidence_for_one_fact) === 2
      && Number(observed.public_typed_facts) === 2
      && Number(observed.open_conflicts) === 1
      && Number(observed.tied_authority_assessments) === 2
      && Number(observed.historical_facts) === 1,
    migrations: migrationChecks,
    settings,
    vector: rowsFrom(extensionRows)[0] || null,
    requiredTables: Object.fromEntries(requiredTables.map((table) => [table, tables.has(table)])),
    requiredViews: Object.fromEntries(requiredViews.map((view) => [view, views.has(view)])),
    resultStatuses: Object.fromEntries(requiredStatuses.map((status) => [status, statuses.has(status)])),
    triggerGuards: triggerChecks,
    constraintChecks: checks,
    observed,
    cleanupComplete: true
  };

  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`Typed knowledge schema validation failed: ${error.message}`);
  process.exitCode = 1;
});
