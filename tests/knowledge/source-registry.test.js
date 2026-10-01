import assert from 'node:assert/strict';
import test from 'node:test';
import {
  knownSourceConflicts,
  phdDepartments,
  sourceCandidates
} from '../../server/knowledge/sourceRegistry/candidateManifest.js';
import {
  trustedSourceHosts,
  validateTrustedSourceUrl
} from '../../server/knowledge/sourceRegistry/trustedSources.js';

test('bootstrap manifest contains exactly the 44 page 31-33 candidates', () => {
  assert.equal(sourceCandidates.length, 44);
  assert.equal(new Set(sourceCandidates.map(({ id }) => id)).size, 44);
  assert.ok(sourceCandidates.every(({ bootstrapArtifactRole }) => bootstrapArtifactRole === 'candidate_manifest_only'));
  assert.ok(sourceCandidates.every(({ bootstrapPages }) => (
    bootstrapPages.length === 3 && bootstrapPages.join(',') === '31,32,33'
  )));
});

test('every candidate initial URL is allowed only by its explicit source policy', () => {
  for (const candidate of sourceCandidates) {
    const result = validateTrustedSourceUrl(candidate.url, { allowGoogleForm: candidate.allowGoogleForm });
    assert.equal(result.approved, true, `${candidate.id}: ${result.reason}`);
    if (candidate.reacquireUrl) {
      const reacquireResult = validateTrustedSourceUrl(candidate.reacquireUrl, { allowGoogleForm: candidate.allowGoogleForm });
      assert.equal(reacquireResult.approved, true, `${candidate.id} replacement: ${reacquireResult.reason}`);
    }
  }
  assert.deepEqual([...trustedSourceHosts].sort(), [
    'docs.google.com',
    'forms.gle',
    'stvincentngp.edu.in',
    'www.stvincentngp.edu.in'
  ]);
  assert.equal(validateTrustedSourceUrl('https://example.com/document.pdf').approved, false);
  assert.equal(validateTrustedSourceUrl('http://stvincentngp.edu.in/document.pdf').approved, false);
  assert.equal(validateTrustedSourceUrl('https://docs.google.com/spreadsheets/d/example', { allowGoogleForm: true }).approved, false);
});

test('stale BCA/MCA bootstrap URLs retain their current official replacements', () => {
  const bca = sourceCandidates.find(({ id }) => id === 'svpcet-bca-academic');
  const mca = sourceCandidates.find(({ id }) => id === 'svpcet-mca-academic');
  assert.equal(bca.url.endsWith('/bachelor-of-computer-application'), true);
  assert.equal(bca.reacquireUrl.endsWith('/bachelor-of-computer-applications'), true);
  assert.equal(mca.url.endsWith('/master-of-computer-application'), true);
  assert.equal(mca.reacquireUrl.endsWith('/master-of-computer-applications'), true);
});

test('PII documents are restricted and never public retrieval sources', () => {
  const restricted = sourceCandidates.filter(({ accessClass }) => accessClass === 'restricted_pii');
  assert.deepEqual(restricted.map(({ id }) => id).sort(), [
    'svpcet-pet-2026-results',
    'svpcet-phd-eligible-candidate-list-2026',
    'svpcet-phd-merit-list-2026-27'
  ]);
  assert.ok(restricted.every(({ publicRetrieval }) => publicRetrieval === false));
});

test('repeated PhD sources preserve all four department relationships', () => {
  const repeated = sourceCandidates.filter(({ discoverySection }) => (
    discoverySection.startsWith('Repeated under each PhD')
  ));
  assert.equal(repeated.length, 14);
  assert.ok(repeated.every(({ appliesTo }) => (
    appliesTo.length === 4 && phdDepartments.every((department) => appliesTo.includes(department))
  )));
});

test('known Stage-2 conflicts remain registered as unresolved metadata', () => {
  assert.equal(knownSourceConflicts.length, 10);
  assert.equal(new Set(knownSourceConflicts.map(({ id }) => id)).size, 10);
  assert.ok(knownSourceConflicts.every(({ sourceIds }) => sourceIds.length >= 1));
});
