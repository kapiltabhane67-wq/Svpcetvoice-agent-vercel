import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { getKnowledgeDatabase } from '../db/knowledge.js';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const serverDirectory = path.join(scriptDirectory, '..');
dotenv.config({ path: path.join(serverDirectory, '.env') });

const validationIds = {
  sourceA: '__stage1_validation_source_a__',
  sourceB: '__stage1_validation_source_b__',
  restricted: '__stage1_validation_restricted__',
  versionA: '__stage1_validation_version_a__',
  versionB: '__stage1_validation_version_b__',
  discoveryA: '__stage1_validation_discovery_a__',
  discoveryB: '__stage1_validation_discovery_b__',
  applicabilityA: '__stage1_validation_applicability_a__',
  applicabilityB: '__stage1_validation_applicability_b__',
  relationship: '__stage1_validation_relationship__',
  hash: 'f'.repeat(64)
};

function rowsFrom(result) {
  return Array.isArray(result) ? result : (result?.rows || []);
}

async function cleanup(database) {
  await database.query('DELETE FROM knowledge.source_relationships WHERE relationship_id = $1', [validationIds.relationship]);
  await database.query(
    'DELETE FROM knowledge.source_applicability WHERE applicability_id IN ($1, $2)',
    [validationIds.applicabilityA, validationIds.applicabilityB]
  );
  await database.query(
    'DELETE FROM knowledge.source_discoveries WHERE discovery_id IN ($1, $2)',
    [validationIds.discoveryA, validationIds.discoveryB]
  );
  await database.query(
    'DELETE FROM knowledge.source_versions WHERE version_id IN ($1, $2)',
    [validationIds.versionA, validationIds.versionB]
  );
  await database.query(
    'DELETE FROM knowledge.sources WHERE source_id IN ($1, $2, $3)',
    [validationIds.sourceA, validationIds.sourceB, validationIds.restricted]
  );
  await database.query('DELETE FROM knowledge.content_objects WHERE content_hash_sha256 = $1', [validationIds.hash]);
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

async function main() {
  const database = getKnowledgeDatabase();
  const expectedMigrations = await localMigrationChecksums();
  const expectedTables = [
    'content_objects',
    'ingestion_runs',
    'schema_migrations',
    'settings',
    'source_acquisition_attempts',
    'source_applicability',
    'source_authority_rules',
    'source_conflict_sources',
    'source_conflicts',
    'source_discoveries',
    'source_relationships',
    'source_versions',
    'sources'
  ];

  const [extensionRows, schemaRows, migrationRows, settingRows, tableRows, constraintRows] = await Promise.all([
    database.query("SELECT extname, extversion FROM pg_extension WHERE extname = 'vector'"),
    database.query("SELECT schema_name FROM information_schema.schemata WHERE schema_name = 'knowledge'"),
    database.query('SELECT version, name, checksum_sha256 FROM knowledge.schema_migrations ORDER BY version'),
    database.query("SELECT key, value FROM knowledge.settings WHERE key IN ('active_academic_year', 'embedding_model', 'knowledge_generation') ORDER BY key"),
    database.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'knowledge' ORDER BY table_name"),
    database.query(`
      SELECT conname
      FROM pg_constraint
      WHERE conrelid IN ('knowledge.sources'::regclass, 'knowledge.source_versions'::regclass)
      ORDER BY conname
    `)
  ]);

  const appliedMigrations = new Map(rowsFrom(migrationRows).map((row) => [String(row.version), row]));
  const migrationChecks = expectedMigrations.map((expected) => ({
    version: expected.version,
    name: expected.name,
    registered: appliedMigrations.has(expected.version),
    checksumMatches: appliedMigrations.get(expected.version)?.checksum_sha256 === expected.checksum
  }));
  const settings = Object.fromEntries(rowsFrom(settingRows).map(({ key, value }) => [key, value]));
  const actualTables = new Set(rowsFrom(tableRows).map(({ table_name }) => table_name));

  let restrictedPublicRejected = false;
  let validPublicAccepted = false;
  let provenanceCounts;
  await cleanup(database);
  try {
    try {
      await database.query(
        `INSERT INTO knowledge.sources
          (source_id, canonical_uri, title, source_type, authority_group, access_class, public_retrieval)
         VALUES ($1, $2, 'Validation restricted source', 'validation', 'validation', 'restricted_pii', TRUE)`,
        [validationIds.restricted, 'validation://restricted']
      );
    } catch (_error) {
      restrictedPublicRejected = true;
    }

    await database.query(
      `INSERT INTO knowledge.content_objects (content_hash_sha256, mime_type)
       VALUES ($1, 'application/pdf')`,
      [validationIds.hash]
    );
    await database.query(
      `INSERT INTO knowledge.sources
        (source_id, canonical_uri, title, source_type, authority_group, access_class, public_retrieval)
       VALUES
        ($1, 'validation://source-a', 'Validation source A', 'validation', 'validation', 'public', TRUE),
        ($2, 'validation://source-b', 'Validation source B', 'validation', 'validation', 'public', FALSE)`,
      [validationIds.sourceA, validationIds.sourceB]
    );
    validPublicAccepted = true;
    await database.query(
      `INSERT INTO knowledge.source_versions
        (version_id, source_id, version_key, content_hash_sha256, academic_year, status)
       VALUES
        ($1, $2, 'validation-a', $5, '2026-27', 'candidate_unverified'),
        ($3, $4, 'validation-b', $5, '2026-27', 'candidate_unverified')`,
      [validationIds.versionA, validationIds.sourceA, validationIds.versionB, validationIds.sourceB, validationIds.hash]
    );
    await database.query(
      `INSERT INTO knowledge.source_discoveries
        (discovery_id, source_id, version_id, original_url, discovered_from_url, website_section, discovery_method)
       VALUES
        ($1, $2, $3, 'https://official.example/document.pdf', 'https://official.example/phd/mechanical', 'Mechanical Engineering', 'official_web_crawl'),
        ($4, $5, $6, 'https://official.example/document-copy.pdf', 'https://official.example/phd/electrical', 'Electrical Engineering', 'official_web_crawl')`,
      [validationIds.discoveryA, validationIds.sourceA, validationIds.versionA, validationIds.discoveryB, validationIds.sourceB, validationIds.versionB]
    );
    await database.query(
      `INSERT INTO knowledge.source_applicability
        (applicability_id, source_id, version_id, scope_type, scope_key)
       VALUES
        ($1, $2, $3, 'department', 'Mechanical Engineering'),
        ($4, $5, $6, 'department', 'Electrical Engineering')`,
      [validationIds.applicabilityA, validationIds.sourceA, validationIds.versionA, validationIds.applicabilityB, validationIds.sourceB, validationIds.versionB]
    );
    await database.query(
      `INSERT INTO knowledge.source_relationships
        (relationship_id, from_source_id, to_source_id, relationship_type)
       VALUES ($1, $2, $3, 'identical_content')`,
      [validationIds.relationship, validationIds.sourceA, validationIds.sourceB]
    );

    const rows = rowsFrom(await database.query(
      `SELECT
        (SELECT COUNT(*)::INT FROM knowledge.content_objects WHERE content_hash_sha256 = $1) AS content_objects,
        (SELECT COUNT(*)::INT FROM knowledge.source_versions WHERE content_hash_sha256 = $1) AS source_versions,
        (SELECT COUNT(*)::INT FROM knowledge.source_discoveries WHERE discovery_id IN ($2, $3)) AS discoveries,
        (SELECT COUNT(*)::INT FROM knowledge.source_applicability WHERE applicability_id IN ($4, $5)) AS applicability_records,
        (SELECT COUNT(*)::INT FROM knowledge.source_relationships WHERE relationship_id = $6) AS relationships`,
      [validationIds.hash, validationIds.discoveryA, validationIds.discoveryB, validationIds.applicabilityA, validationIds.applicabilityB, validationIds.relationship]
    ));
    provenanceCounts = rows[0];
  } finally {
    await cleanup(database);
  }

  const report = {
    ok: rowsFrom(extensionRows).length === 1
      && rowsFrom(schemaRows).length === 1
      && expectedMigrations.length > 0
      && migrationChecks.every(({ registered, checksumMatches }) => registered && checksumMatches)
      && expectedTables.every((table) => actualTables.has(table))
      && settings.active_academic_year === '2026-27'
      && settings.embedding_model === 'gemini-embedding-2'
      && restrictedPublicRejected
      && validPublicAccepted
      && Number(provenanceCounts?.content_objects) === 1
      && Number(provenanceCounts?.source_versions) === 2,
    extension: rowsFrom(extensionRows)[0] || null,
    schemaExists: rowsFrom(schemaRows).length === 1,
    migrations: migrationChecks,
    settings,
    tables: Object.fromEntries(expectedTables.map((table) => [table, actualTables.has(table)])),
    constraints: {
      names: rowsFrom(constraintRows).map(({ conname }) => conname),
      restrictedPublicRejected,
      validPublicAccepted
    },
    provenance: provenanceCounts,
    cleanupComplete: true
  };

  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`Knowledge database validation failed: ${error.message}`);
  process.exitCode = 1;
});
