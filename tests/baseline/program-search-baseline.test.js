import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';

const requiredQueries = [
  'CSE', 'CS', 'B.Tech CSE', 'B tech CS', 'computer science',
  'Mechanical', 'Mech', 'Electrical', 'EE', 'ENTC', 'ETC', 'E&TC',
  'IT', 'Civil', 'Data Science', 'CSE DS', 'AI', 'CSBS', 'Cyber Security',
  'Industrial IoT', 'IIoT', 'Robotics AI', 'RAI', 'DSY',
  'direct second year', 'lateral entry', 'diploma entry'
];

test('Stage-0 baseline records every mandated alias/search case', async () => {
  const fixtureUrl = new URL('../fixtures/program-search-baseline.json', import.meta.url);
  const baseline = JSON.parse(await fs.readFile(fixtureUrl, 'utf8'));
  const recordedQueries = new Set(baseline.cases.map(({ query }) => query));

  assert.deepEqual([...requiredQueries].sort(), [...recordedQueries].sort());
  assert.ok(baseline.knownFailures.some((failure) => failure.includes('substring')));
  assert.ok(baseline.knownFailures.some((failure) => failure.includes('direct second year')));
});
