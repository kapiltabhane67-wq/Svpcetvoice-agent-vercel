import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';
import { runKnowledgeMigrations, splitMigrationStatements } from '../../server/db/migrateKnowledge.js';

test('migration statement splitting uses explicit breakpoints', () => {
  assert.deepEqual(
    splitMigrationStatements('SELECT 1;\n-- statement-breakpoint\nSELECT 2;'),
    ['SELECT 1;', 'SELECT 2;']
  );
});

test('foundation migration establishes versioned sources and field-specific authority', async () => {
  const migrationUrl = new URL('../../server/db/migrations/knowledge/001_knowledge_foundation.sql', import.meta.url);
  const sql = await fs.readFile(migrationUrl, 'utf8');

  assert.match(sql, /knowledge\.sources/);
  assert.match(sql, /knowledge\.source_versions/);
  assert.match(sql, /content_hash_sha256/);
  assert.match(sql, /field_key TEXT NOT NULL DEFAULT '\*'/);
  assert.match(sql, /access_class IN \('public', 'restricted_pii', 'restricted_internal'\)/);
  assert.match(sql, /NOT public_retrieval OR access_class = 'public'/);
});

test('content deduplication preserves independent provenance and applicability', async () => {
  const migrationUrl = new URL('../../server/db/migrations/knowledge/002_content_provenance.sql', import.meta.url);
  const sql = await fs.readFile(migrationUrl, 'utf8');

  assert.match(sql, /knowledge\.content_objects/);
  assert.match(sql, /content_hash_sha256 TEXT PRIMARY KEY/);
  assert.match(sql, /knowledge\.source_discoveries/);
  assert.match(sql, /original_url TEXT NOT NULL/);
  assert.match(sql, /discovered_from_url TEXT/);
  assert.match(sql, /website_section TEXT/);
  assert.match(sql, /knowledge\.source_applicability/);
  assert.match(sql, /scope_type TEXT NOT NULL/);
  assert.match(sql, /knowledge\.source_relationships/);
  assert.doesNotMatch(sql, /UNIQUE\s*\(\s*content_hash_sha256\s*\).*source_versions/is);
});

test('source-registry migration records classification, acquisition and conflicts only', async () => {
  const migrationUrl = new URL('../../server/db/migrations/knowledge/003_source_registry.sql', import.meta.url);
  const sql = await fs.readFile(migrationUrl, 'utf8');

  assert.match(sql, /classification IN \('current', 'historical', 'reference', 'candidate_unverified'\)/);
  assert.match(sql, /knowledge\.source_acquisition_attempts/);
  assert.match(sql, /knowledge\.source_conflicts/);
  assert.match(sql, /knowledge\.source_conflict_sources/);
  assert.doesNotMatch(sql, /embedding|vector\s*\(/i);
  assert.doesNotMatch(sql, /canonicalAnswer|structured_facts/i);
});

test('migration runner applies foundation and central settings without credentials in output', async () => {
  const calls = [];
  const appliedMigrations = new Map();
  const fakeDatabase = {
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (sql.includes('SELECT version, checksum_sha256')) {
        return [...appliedMigrations].map(([version, checksum_sha256]) => ({ version, checksum_sha256 }));
      }
      if (sql.includes('INSERT INTO knowledge.schema_migrations')) {
        appliedMigrations.set(params[0], params[2]);
      }
      return [];
    }
  };

  const result = await runKnowledgeMigrations({
    env: {
      KNOWLEDGE_DATABASE_URL: 'postgresql://secret.example/database',
      ACTIVE_ACADEMIC_YEAR: '2026-27',
      KNOWLEDGE_EMBEDDING_MODEL: 'gemini-embedding-2'
    },
    query: fakeDatabase
  });

  assert.deepEqual(result.applied, ['001', '002', '003', '004', '005', '006', '007', '008', '009', '010', '011', '012', '013', '014']);
  assert.ok(calls.some(({ sql }) => sql.includes('ON knowledge.extracted_pages FOR EACH ROW EXECUTE FUNCTION knowledge.bump_service_revision()')));
  assert.ok(calls.some(({ sql }) => sql.includes('CREATE EXTENSION IF NOT EXISTS vector')));
  assert.ok(calls.some(({ sql }) => sql.includes('CREATE TABLE IF NOT EXISTS knowledge.sources')));
  assert.ok(calls.some(({ sql }) => sql.includes('CREATE TABLE IF NOT EXISTS knowledge.content_objects')));
  assert.ok(calls.some(({ sql }) => sql.includes('CREATE TABLE IF NOT EXISTS knowledge.source_acquisition_attempts')));
  assert.ok(calls.some(({ sql }) => sql.includes('CREATE TABLE IF NOT EXISTS knowledge.fact_scopes')));
  assert.ok(calls.some(({ sql }) => sql.includes('CREATE TABLE IF NOT EXISTS knowledge.fee_components')));
  assert.ok(calls.some(({ sql }) => sql.includes('CREATE TABLE IF NOT EXISTS knowledge.extracted_documents')));
  assert.ok(calls.some(({ sql }) => sql.includes('CREATE TABLE IF NOT EXISTS knowledge.extracted_pages')));
  assert.ok(calls.some(({ sql }) => sql.includes('CREATE TABLE IF NOT EXISTS knowledge.fact_extraction_candidates')));
  assert.ok(calls.some(({ sql }) => sql.includes('CREATE TABLE IF NOT EXISTS knowledge.rag_chunks')));
  assert.ok(calls.some(({ params }) => params.includes('2026-27')));
  assert.equal(JSON.stringify(result).includes('secret.example'), false);

  const foundationCallsAfterFirstRun = calls.filter(({ sql }) => (
    sql.includes('CREATE TABLE IF NOT EXISTS knowledge.sources')
  )).length;
  const rerun = await runKnowledgeMigrations({
    env: {
      KNOWLEDGE_DATABASE_URL: 'postgresql://secret.example/database',
      ACTIVE_ACADEMIC_YEAR: '2026-27',
      KNOWLEDGE_EMBEDDING_MODEL: 'gemini-embedding-2'
    },
    query: fakeDatabase
  });

  assert.deepEqual(rerun.applied, []);
  assert.ok(rerun.skipped.includes('001'));
  assert.ok(rerun.skipped.includes('002'));
  assert.ok(rerun.skipped.includes('003'));
  assert.ok(rerun.skipped.includes('004'));
  assert.ok(rerun.skipped.includes('005'));
  assert.ok(rerun.skipped.includes('006'));
  assert.ok(rerun.skipped.includes('007'));
  assert.ok(rerun.skipped.includes('008'));
  assert.ok(rerun.skipped.includes('009'));
  assert.ok(rerun.skipped.includes('010'));
  assert.ok(rerun.skipped.includes('011'));
  assert.ok(rerun.skipped.includes('012'));
  assert.equal(
    calls.filter(({ sql }) => sql.includes('CREATE TABLE IF NOT EXISTS knowledge.sources')).length,
    foundationCallsAfterFirstRun
  );
});
