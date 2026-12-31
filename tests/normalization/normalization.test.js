import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';
import {
  createConversationContext,
  loadActiveAcademicYear,
  normalizeKnowledgeQuery,
  normalizeKnowledgeQueryWithSettings
} from '../../server/knowledge/normalization/index.js';

const ACTIVE_YEAR = '2026-27';
const resolve = (text, context) => normalizeKnowledgeQuery({
  text,
  context,
  activeAcademicYear: ACTIVE_YEAR
});

test('English documentation and Hinglish requests replace the previous topic',()=>{
  for(const text of ['MBA ke liye kaunse kagaz lagenge','MBA ke kaagaz batao','MBA ke dastavez batao','MBA ke dastavej chahiye','MBA documentation']){
    const r=resolve(text,{program:'btech',admissionRoute:'direct_second_year',lastIntent:'eligibility'});
    assert.equal(r.intent,'documents',text);assert.equal(r.updatedContext.program,'mba');assert.equal(r.updatedContext.admissionRoute,null);
  }
  for(const text of ['MCA mein admission ke liye kya yogyata chahiye','MCA ki patrata kya hai']){
    const r=resolve(text,{program:'mba',lastIntent:'documents'});
    assert.equal(r.intent,'eligibility',text);assert.equal(r.updatedContext.program,'mca');
  }
});

test('programme aliases resolve to canonical identifiers', () => {
  const cases = [
    ['b tech', 'btech'], ['btech', 'btech'], ['B.Tech', 'btech'], ['BTEC', 'btech'],
    ['M.Tech', 'mtech'], ['BBA', 'bba'], ['BCA', 'bca'], ['MBA', 'mba'],
    ['MCA', 'mca'], ['Ph.D.', 'phd'], ['B.Voc', 'bvoc'], ['Bachelor of Vocation', 'bvoc'], ['बीवोक', 'bvoc'], ['Vivo', 'bvoc']
  ];
  for (const [query, expected] of cases) {
    assert.equal(resolve(query).resolved.program, expected, query);
  }
});

test('all active B.Tech branch aliases resolve without substring matching', () => {
  const cases = [
    ['CSE', 'computer_science_engineering'],
    ['CS', 'computer_science_engineering'],
    ['computer science', 'computer_science_engineering'],
    ['Mechanical', 'mechanical_engineering'],
    ['Mech', 'mechanical_engineering'],
    ['Electrical', 'electrical_engineering'],
    ['EE', 'electrical_engineering'],
    ['ENTC', 'electronics_telecommunication'],
    ['ETC', 'electronics_telecommunication'],
    ['E&TC', 'electronics_telecommunication'],
    ['E and TC', 'electronics_telecommunication'],
    ['IT', 'information_technology'],
    ['Civil', 'civil_engineering'],
    ['Data Science', 'computer_science_data_science'],
    ['CSE DS', 'computer_science_data_science'],
    ['CSBS', 'computer_science_business_systems'],
    ['Cyber Security', 'computer_science_cyber_security'],
    ['Industrial IoT', 'industrial_iot'],
    ['IIoT', 'industrial_iot'],
    ['Robotics AI', 'robotics_artificial_intelligence'],
    ['RAI', 'robotics_artificial_intelligence']
  ];
  for (const [query, expected] of cases) {
    const result = resolve(query);
    assert.equal(result.resolved.branch, expected, query);
    assert.equal(result.updatedContext.program, 'btech', query);
  }
});

test('M.Tech specializations resolve and imply M.Tech only when unambiguous', () => {
  const cases = [
    ['big data analytics', 'big_data_analytics'],
    ['automotive technology', 'automotive_technology'],
    ['power electronics and power systems', 'power_electronics_power_systems'],
    ['embedded systems and VLSI design', 'embedded_system_vlsi'],
    ['structural engineering', 'structural_engineering'],
    ['AI ML course', 'computer_science_ai_ml']
  ];
  for (const [query, expected] of cases) {
    const result = resolve(query);
    assert.equal(result.resolved.branch, expected, query);
    assert.equal(result.updatedContext.program, 'mtech', query);
  }
});

test('short aliases are exact tokens and never accidental substrings', () => {
  const falsePositiveCases = [
    ['electronics admission', 'computer_science_engineering'],
    ['benefits of hostel', 'information_technology'],
    ['committee details', 'information_technology'],
    ['career guidance', 'electrical_engineering'],
    ['said course name', 'artificial_intelligence'],
    ['staircase facilities', 'artificial_intelligence']
  ];
  for (const [query, forbidden] of falsePositiveCases) {
    const result = resolve(query);
    assert.notEqual(result.resolved.branch, forbidden, query);
    assert.equal(result.ambiguities.some(({ candidates }) => candidates?.some((item) => item === forbidden)), false, query);
  }
});

test('AI and generic computer requests remain ambiguous instead of guessing', () => {
  const ai = resolve('AI course');
  assert.equal(ai.status, 'needs_clarification');
  assert.equal(ai.resolved.branch, undefined);
  assert.deepEqual(
    ai.ambiguities.find(({ dimension }) => dimension === 'branch').candidates,
    ['artificial_intelligence', 'computer_science_ai_ml', 'robotics_artificial_intelligence']
  );

  const btechAi = resolve('B.Tech AI course');
  assert.deepEqual(
    btechAi.ambiguities.find(({ dimension }) => dimension === 'branch').candidates,
    ['artificial_intelligence', 'robotics_artificial_intelligence']
  );

  const computer = resolve('BTEC computer');
  assert.equal(computer.resolved.program, 'btech');
  assert.equal(computer.ambiguities.find(({ dimension }) => dimension === 'branch').reason, 'multiple_canonical_matches');
});

test('existing programme context narrows aliases without trapping an explicit topic change', () => {
  const mtech = resolve('M.Tech fee').updatedContext;
  const ai = resolve('AI', mtech);
  assert.equal(ai.resolved.branch, 'computer_science_ai_ml');
  assert.equal(ai.updatedContext.program, 'mtech');

  const btech = resolve('B.Tech fee').updatedContext;
  const automotive = resolve('automotive instead', btech);
  assert.equal(automotive.updatedContext.branch, 'automotive_technology');
  assert.equal(automotive.updatedContext.program, 'mtech');
});

test('programme and branch compatibility is enforced', () => {
  const valid = resolve('B.Tech CSE');
  assert.equal(valid.resolved.program, 'btech');
  assert.equal(valid.resolved.branch, 'computer_science_engineering');

  const spoken = resolve('B tech CS');
  assert.equal(spoken.resolved.program, 'btech');
  assert.equal(spoken.resolved.branch, 'computer_science_engineering');

  const phd = resolve('PhD Mechanical');
  assert.equal(phd.resolved.program, 'phd');
  assert.equal(phd.resolved.branch, 'mechanical_engineering');

  const incompatible = resolve('B.Tech automotive technology');
  assert.equal(incompatible.resolved.branch, undefined);
  assert.equal(incompatible.ambiguities.find(({ dimension }) => dimension === 'branch').reason, 'incompatible_programme_context');
});

test('alias resolver implementation contains no substring includes matching', async () => {
  const resolverUrl = new URL('../../server/knowledge/normalization/entityResolver.js', import.meta.url);
  const source = await fs.readFile(resolverUrl, 'utf8');
  assert.doesNotMatch(source, /\.includes\s*\(/);
  assert.match(source, /tokensMatchAt/);
});

test('DSY aliases resolve the route and infer B.Tech', () => {
  for (const query of ['DSY', 'direct second year', 'lateral entry', 'diploma entry']) {
    const result = resolve(query);
    assert.equal(result.resolved.admissionRoute, 'direct_second_year', query);
    assert.equal(result.updatedContext.program, 'btech', query);
  }
  assert.equal(resolve('B.Tech first year admission').resolved.admissionRoute, 'first_year');
});

test('intent resolution is deterministic and specific intents outrank broad admission terms', () => {
  const cases = [
    ['B.Tech admission eligibility', 'eligibility'],
    ['CSE fee structure', 'fee'],
    ['documents required', 'documents'],
    ['sanctioned intake', 'intake'],
    ['which entrance exam', 'entrance_exam'],
    ['admission procedure', 'admission_process'],
    ['last date for admission', 'deadline'],
    ['admission schedule', 'date'],
    ['scholarship details', 'scholarship'],
    ['hostel room', 'hostel'],
    ['PET exam', 'pet'],
    ['admission contact number', 'contact'],
    ['application form', 'application'],
    ['please call me back', 'callback']
  ];
  for (const [query, expected] of cases) assert.equal(resolve(query).intent, expected, query);
});

test('missing-context rules ask only for dimensions required by the resolved intent', () => {
  assert.deepEqual(resolve('What is eligibility?').missing, ['program']);
  assert.deepEqual(resolve('CSE eligibility?').missing, ['admissionRoute']);
  assert.deepEqual(resolve('What is the fee?').missing, ['program']);
  assert.deepEqual(resolve('B.Tech fee?').missing, ['admissionRoute', 'category']);
  assert.deepEqual(resolve('M.Tech fee?').missing, []);
  assert.deepEqual(resolve('hostel details').missing, []);
  assert.deepEqual(resolve('B.Tech sanctioned intake').missing, []);
});

test('multi-turn fee context preserves programme, route, category, gender and intent', () => {
  const first = resolve('B.Tech fee?');
  const second = resolve('first year', first.updatedContext);
  const third = resolve('OBC girls', second.updatedContext);

  assert.equal(third.intent, 'fee');
  assert.equal(third.detectedIntent, null);
  assert.equal(third.updatedContext.program, 'btech');
  assert.equal(third.updatedContext.admissionRoute, 'first_year');
  assert.equal(third.updatedContext.category, 'obc');
  assert.equal(third.updatedContext.gender, 'female');
  assert.deepEqual(third.missing, []);
});

test('OBC needs gender for fee while categories without gender-specific rows do not', () => {
  const obc = resolve('B.Tech first year OBC fee');
  assert.deepEqual(obc.missing, ['gender']);
  const sc = resolve('B.Tech first year SC fee');
  assert.deepEqual(sc.missing, []);
});

test('corrections replace stale branch context deterministically', () => {
  const first = resolve('CSE eligibility');
  const corrected = resolve('No, I meant IT', first.updatedContext);
  assert.equal(corrected.correction, true);
  assert.equal(corrected.updatedContext.branch, 'information_technology');
  assert.equal(corrected.updatedContext.program, 'btech');
  assert.equal(corrected.updatedContext.lastIntent, 'eligibility');
  assert.equal(corrected.changes.some(({ field, from, to }) => (
    field === 'branch' && from === 'computer_science_engineering' && to === 'information_technology'
  )), true);

  const inline = resolve('not CSE, IT', first.updatedContext);
  assert.equal(inline.updatedContext.branch, 'information_technology');
  assert.equal(inline.ambiguities.length, 0);

  for (const phrase of ['actually Mechanical', 'change it to Mechanical', 'Mechanical instead']) {
    const result = resolve(phrase, first.updatedContext);
    assert.equal(result.updatedContext.branch, 'mechanical_engineering', phrase);
  }
});

test('explicit programme changes clear incompatible branch and route state', () => {
  const btech = resolve('B.Tech CSE direct second year eligibility');
  const mca = resolve('Now MCA eligibility', btech.updatedContext);
  assert.equal(mca.updatedContext.program, 'mca');
  assert.equal(mca.updatedContext.branch, null);
  assert.equal(mca.updatedContext.admissionRoute, null);
  assert.deepEqual(mca.missing, []);
});

test('Hindi B.Voc correction replaces stale B.Tech DSY context and keeps diploma as qualification',()=>{
  const stale={program:'btech',admissionRoute:'direct_second_year',lastIntent:'admission_process'};
  const correction=resolve('तूने बीटेक के बारे में क्यों बात कर रहा है? अपन तो बीवोक के बारे में बात कर रहे थे ना?',stale);
  assert.equal(correction.correction,true);
  assert.equal(correction.updatedContext.program,'bvoc');
  assert.equal(correction.updatedContext.admissionRoute,null);
  assert.equal(correction.ambiguities.length,0);
  const qualification=resolve('Vivo ke liye jo chahiye, wahi mera diploma hai');
  assert.equal(qualification.updatedContext.program,'bvoc');
  assert.equal(qualification.updatedContext.qualification,'diploma');
});

test('context reset clears stale state but retains the centralized academic year', () => {
  const existing = resolve('B.Tech CSE first year OBC girls fee').updatedContext;
  const reset = resolve('start over', existing);
  assert.equal(reset.reset, true);
  assert.equal(reset.updatedContext.program, null);
  assert.equal(reset.updatedContext.branch, null);
  assert.equal(reset.updatedContext.category, null);
  assert.equal(reset.updatedContext.lastIntent, null);
  assert.equal(reset.updatedContext.academicYear, ACTIVE_YEAR);

  const newTopic = resolve('new question MCA eligibility', existing);
  assert.equal(newTopic.updatedContext.program, 'mca');
  assert.equal(newTopic.updatedContext.branch, null);
  assert.equal(newTopic.intent, 'eligibility');
});

test('academic year comes from centralized configuration and supports explicit overrides', async () => {
  const context = createConversationContext({
    env: { ACTIVE_ACADEMIC_YEAR: '2027-28' }
  });
  assert.equal(context.academicYear, '2027-28');

  const databaseYear = await loadActiveAcademicYear({
    env: { ACTIVE_ACADEMIC_YEAR: '2027-28' },
    query: { async query() { return [{ value: '2028-29' }]; } }
  });
  assert.equal(databaseYear, '2028-29');

  const databaseBacked = await normalizeKnowledgeQueryWithSettings({
    text: 'B.Tech eligibility',
    env: { ACTIVE_ACADEMIC_YEAR: '2027-28' },
    query: { async query() { return [{ value: '2028-29' }]; } }
  });
  assert.equal(databaseBacked.updatedContext.academicYear, '2028-29');

  const explicit = resolve('B.Tech eligibility for 2027-28');
  assert.equal(explicit.resolved.academicYear, '2027-28');
  assert.equal(explicit.updatedContext.academicYear, '2027-28');

  const invalid = resolve('eligibility for 2027-29');
  assert.equal(invalid.ambiguities.find(({ dimension }) => dimension === 'academicYear').reason, 'invalid_academic_year');
});

test('category, gender, domicile, board, candidate type and exams normalize independently', () => {
  const result = resolve('OBC girl Maharashtra domicile CBSE all India candidate JEE Main');
  assert.equal(result.resolved.category, 'obc');
  assert.equal(result.resolved.gender, 'female');
  assert.equal(result.resolved.domicile, 'maharashtra');
  assert.equal(result.resolved.board, 'cbse');
  assert.equal(result.resolved.candidateType, 'all_india');
  assert.equal(result.resolved.entranceExam, 'jee_main');
});

test('voice-style and mixed Hindi-English phrasing resolves predictably', () => {
  const cases = [
    ['B tech ka eligibility kya hai', 'eligibility', 'btech', null, null],
    ['mech admission', 'admission_process', 'btech', 'mechanical_engineering', null],
    ['CS ka fee', 'fee', 'btech', 'computer_science_engineering', null],
    ['ENTC fees', 'fee', 'btech', 'electronics_telecommunication', null],
    ['direct second year ka eligibility', 'eligibility', 'btech', null, 'direct_second_year'],
    ['computer science admission', 'admission_process', 'btech', 'computer_science_engineering', null],
    ['AI ML course', 'programme', 'mtech', 'computer_science_ai_ml', null]
  ];
  for (const [query, intent, program, branch, route] of cases) {
    const result = resolve(query);
    assert.equal(result.intent, intent, query);
    assert.equal(result.updatedContext.program, program, query);
    if (branch) assert.equal(result.updatedContext.branch, branch, query);
    if (route) assert.equal(result.updatedContext.admissionRoute, route, query);
  }
});

test('normalization returns a stable structured response contract', () => {
  const result = resolve('CSE eligibility');
  assert.deepEqual(Object.keys(result), [
    'status', 'intent', 'detectedIntent', 'normalizedText', 'resolved', 'missing',
    'ambiguities', 'updatedContext', 'changes', 'correction', 'reset'
  ]);
  assert.equal(result.status, 'needs_clarification');
  assert.equal(result.intent, 'eligibility');
  assert.deepEqual(result.resolved, {
    branch: 'computer_science_engineering',
    program: 'btech'
  });
  assert.deepEqual(result.missing, ['admissionRoute']);
  assert.equal(result.updatedContext.program, 'btech');
});

test('unrecognized text does not silently resolve from model memory', () => {
  const result = resolve('tell me something surprising');
  assert.equal(result.status, 'not_found');
  assert.equal(result.intent, null);
  assert.deepEqual(result.resolved, {});
});
