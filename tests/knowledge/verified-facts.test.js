import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';
import { allSpecs, findEvidence } from '../../server/knowledge/facts/stage6Extractor.js';

const migrationUrl = new URL(
  '../../server/db/migrations/knowledge/009_verified_fact_extraction.sql',
  import.meta.url
);

test('Stage 6 extraction recipes cover every required core programme and multiple branches', () => {
  const specs = allSpecs();
  const programmes = new Set(specs.map((spec) => spec.programmeId).filter(Boolean));
  for (const programme of ['btech', 'mtech', 'bba', 'bca', 'mba', 'mca', 'phd']) {
    assert.ok(programmes.has(programme), `missing ${programme}`);
  }
  assert.ok(new Set(specs.filter((spec) => spec.programmeId === 'btech').map((spec) => spec.branchId).filter(Boolean)).size >= 12);
  assert.ok(new Set(specs.filter((spec) => spec.programmeId === 'mtech').map((spec) => spec.branchId).filter(Boolean)).size >= 6);
  assert.ok(specs.filter((spec) => spec.factType === 'fee_component').length >= 250);
  assert.ok(specs.some((spec) => spec.factType === 'phd_vacancy'));
  assert.equal(specs.some((spec) => spec.factType === 'cutoff'), false);
});

test('evidence matching requires an exact normalized anchor and prevents loose substring promotion', () => {
  const page = {
    extracted_page_id: 'page-1', source_id: 'source-1', version_id: 'version-1',
    page_number: 1, normalized_text: 'Electronics programme. CS is not stated here.',
    access_class: 'public'
  };
  const corpus = new Map([['source-1', [page]]]);
  assert.equal(findEvidence(corpus, { sourceId: 'source-1', anchor: 'Computer Science' }), null);
  assert.equal(findEvidence(corpus, { sourceId: 'source-1', anchor: 'Electronics programme' })?.page_number, 1);
});

test('Stage 6 schema requires active page evidence and retains review candidates', async () => {
  const sql = await fs.readFile(migrationUrl, 'utf8');
  assert.match(sql, /verified evidence requires an extracted page locator/);
  assert.match(sql, /active successful extracted page/);
  assert.match(sql, /candidate.*verified.*low_confidence.*rejected.*conflict/s);
  assert.match(sql, /programme_duration_records/);
  assert.doesNotMatch(sql, /canonicalAnswer|canonical_answer|embedding|rag_chunk|queryKnowledge/i);
});
