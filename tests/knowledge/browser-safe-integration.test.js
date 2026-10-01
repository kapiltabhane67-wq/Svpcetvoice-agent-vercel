import test from 'node:test';
import assert from 'node:assert/strict';
import { createBrowserKnowledge, knowledgeForConversation, knowledgeDisplay } from '../../client/src/voice/browserKnowledge.js';
const flush = () => new Promise(resolve => setImmediate(resolve));
function setup(query, options = {}) {
  const text = [], audio = [], metrics = [];
  const brain = createBrowserKnowledge({ query, display: (...row) => text.push(row), release: data => audio.push(data), clearPlayback() {}, onMetric: row => metrics.push(row), ...options });
  return { brain, text, audio, metrics };
}
const result = { status: 'ok', canonicalAnswer: '2026-27: CSE sanctioned intake 120 (not current vacancy).',
  facts: [{ assertionId: 'intake', type: 'sanctioned_intake', value: { sanctioned_intake: 120 }, programmeName: 'B.Tech', branchName: 'CSE', evidenceIds: ['e1'] }],
  evidence: [{ sourceTitle: 'Supplied college PDF', sourceVersionId: 'v2', page: 3, text: 'Raw text is not approved prose.' }],
  updatedContext: { program: 'btech', branch: 'computer_science_engineering', lastIntent: 'intake' } };

test('full conversational sentences and Hinglish stream immediately without automatic lookups', () => {
  const h = setup(() => assert.fail('ordinary conversation must not automatically retrieve'));
  h.brain.audio('opening');
  for (const input of ['Hey! I want to talk to you. More.', 'I am confused, help me choose', 'I like coding but I struggle with maths',
    'haan, mujhse baat karo', 'थोड़ा धीरे बोलो', 'Can you explain that more simply?', 'yes']) {
    h.brain.input(input); h.brain.audio('immediate'); h.brain.output('A natural reply'); h.brain.complete();
  }
  assert.equal(h.audio.length, 8); assert.equal(h.text.length, 7);
  assert.ok(h.text.every(row => row[1] === null)); h.brain.dispose();
});

test('knowledge is delivered to model before spoken answer, without a duplicate database transcript', async () => {
  const h = setup(async () => result);
  h.brain.input('What is the CSE intake?');
  const pending = h.brain.lookup('CSE sanctioned intake');
  const id = h.brain.snapshot().turnId;
  h.brain.audio('premature'); h.brain.output('premature'); h.brain.complete();
  const response = await pending;
  assert.equal(response.approvedAnswer, result.canonicalAnswer);
  assert.equal(response.facts[0].value.sanctioned_intake, 120);
  assert.equal(response.sources[0].sourceVersionId, 'v2');
  assert.doesNotMatch(JSON.stringify(response), /Raw text is not approved/);
  h.brain.audio('not delivered yet'); assert.deepEqual(h.audio, []); assert.deepEqual(h.text, []);
  assert.equal(h.brain.toolResponseSent(id), true);
  h.brain.audio('grounded'); h.brain.output('The 2026–27 sanctioned intake for CSE is 120; that is not current vacancy.');
  assert.deepEqual(h.audio, ['grounded']); assert.equal(h.text.length, 1); h.brain.dispose();
});

for (const status of ['needs_clarification', 'not_found', 'low_confidence', 'conflict', 'restricted', 'service_unavailable']) {
  test(status + ' never supplies disputed or private facts to the conversational model', async () => {
    const h = setup(async () => ({ ...result, status, canonicalAnswer: 'FORBIDDEN_VALUE', facts: [{ value: 'FORBIDDEN_VALUE' }],
      narrativeAnswer: { text: 'FORBIDDEN_VALUE' }, evidence: [{ text: 'FORBIDDEN_VALUE' }], clarification: 'Which programme are you asking about?' }));
    h.brain.input('What is the fee?');
    const response = await h.brain.lookup('fee');
    assert.equal(response.status, status);
    assert.doesNotMatch(JSON.stringify(response), /FORBIDDEN_VALUE/);
    assert.deepEqual(response.facts, []); assert.deepEqual(response.sources, []);
    assert.doesNotMatch(response.suggestedReply, /Knowledge status|Verified answer|\[not_found\]/);
    h.brain.toolResponseSent(h.brain.snapshot().turnId); h.brain.audio('natural explanation');
    assert.equal(h.audio.length, 1); h.brain.dispose();
  });
}

test('historical information remains labelled; typed and narrative values are preserved', () => {
  const response = knowledgeForConversation({ ...result, status: 'historical_only', canonicalAnswer: '2025-26: full fee ₹20,739.',
    narrativeAnswer: { text: 'The published policy requires the listed documents.' } });
  assert.match(response.suggestedReply, /older|historical/i);
  assert.match(response.approvedAnswer, /2025-26.*20,739/);
  assert.equal(response.approvedExplanation, 'The published policy requires the listed documents.');
});

test('same lookup deduplicates, different questions retain context and corrections', async () => {
  const inputs = [];
  const h = setup(async (question, context) => {
    inputs.push({ question, context });
    return { ...result, updatedContext: { program: 'btech', branch: question.includes('IT') ? 'information_technology' : 'computer_science_engineering' } };
  });
  h.brain.input('What is its intake?');
  const a = h.brain.lookup('CSE intake');
  assert.equal(h.brain.lookup('CSE intake'), a);
  await a; h.brain.toolResponseSent(h.brain.snapshot().turnId); h.brain.complete();
  h.brain.input('No, I meant IT'); await h.brain.lookup('IT intake');
  assert.equal(inputs.length, 2); assert.equal(inputs[0].question, 'CSE intake');
  assert.equal(inputs[1].context.branch, 'computer_science_engineering');
  assert.equal(h.brain.snapshot().context.branch, 'information_technology'); h.brain.dispose();
});

test('two different tool questions in the same turn both retrieve in context order', async () => {
  const inputs = [];
  const h = setup(async (question, context) => { inputs.push({ question, context }); return result; });
  const a = h.brain.lookup('CSE intake'); const b = h.brain.lookup('CSE documents');
  await Promise.all([a, b]);
  assert.deepEqual(inputs.map(x => x.question), ['CSE intake', 'CSE documents']);
  assert.equal(inputs[1].context.program, 'btech'); h.brain.dispose();
});

test('new independent topic clears filters and backend empty context replaces old context', async () => {
  const inputs = [];
  const h = setup(async (question, context) => { inputs.push(context); return inputs.length === 1 ? result : { status: 'not_found', updatedContext: {} }; });
  await h.brain.lookup('CSE intake'); h.brain.toolResponseSent(h.brain.snapshot().turnId); h.brain.complete();
  h.brain.input('Start over, what courses are available?');
  await h.brain.lookup('What courses are available?', { resetContext: true });
  assert.deepEqual(inputs[1], {}); assert.deepEqual(h.brain.snapshot().context, {}); h.brain.dispose();
});

test('interrupted request cannot speak, return stale facts or overwrite new context', async () => {
  let resolve;
  const h = setup(() => new Promise(r => { resolve = r; }));
  const pending = h.brain.lookup('CSE intake'); const id = h.brain.snapshot().turnId;
  await flush(); h.brain.interrupt(); h.brain.audio('late'); h.brain.output('late');
  assert.equal(await pending, null); assert.equal(h.brain.toolResponseSent(id), false);
  resolve(result); await flush();
  assert.deepEqual(h.brain.snapshot().context, {}); assert.deepEqual(h.text, []); assert.deepEqual(h.audio, []);
  h.brain.input('Actually just talk with me'); h.brain.audio('conversation');
  assert.deepEqual(h.audio, ['conversation']); h.brain.dispose();
});

test('start-over remains effective even when the new topic lookup is unavailable', async () => {
  let calls=0;
  const h=setup(async()=>{if(calls++)throw new Error('unavailable');return result;});
  await h.brain.lookup('CSE intake');h.brain.toolResponseSent(h.brain.snapshot().turnId);h.brain.complete();
  h.brain.input('Start over');const response=await h.brain.lookup('Courses',{resetContext:true});
  assert.equal(response.status,'service_unavailable');assert.deepEqual(h.brain.snapshot().context,{});h.brain.dispose();
});

test('late ASR finished marker does not cancel an in-flight lookup', async () => {
  let resolve; const h = setup(() => new Promise(r => { resolve = r; }));
  h.brain.input('CSE intake');
  const pending = h.brain.lookup('CSE intake'); const id = h.brain.snapshot().turnId;
  await flush(); h.brain.input('', true); resolve(result);
  assert.equal((await pending).status, 'ok'); assert.equal(h.brain.snapshot().turnId, id); h.brain.dispose();
});

test('timeout works even if a dependency ignores abort; late completion cannot change context', async () => {
  let resolve;
  const h = setup(() => new Promise(r => { resolve = r; }), { timeoutMs: 15 });
  const response = await h.brain.lookup('fee');
  assert.equal(response.status, 'service_unavailable');
  resolve(result); await flush(); assert.deepEqual(h.brain.snapshot().context, {}); h.brain.dispose();
});

test('dependency errors and invalid responses give a natural unavailable reply without leaking secrets', async () => {
  for (const query of [async () => { throw new Error('postgres://secret'); }, async () => ({ status: 'unexpected', canonicalAnswer: 'secret' })]) {
    const h = setup(query); const response = await h.brain.lookup('fee');
    assert.equal(response.status, 'service_unavailable'); assert.doesNotMatch(JSON.stringify(response), /secret/); h.brain.dispose();
  }
});

test('tool-first turn after opening establishes fresh identity; dispose stops all late output', async () => {
  const h = setup(async () => result); h.brain.complete(); const openingId = h.brain.snapshot().turnId;
  const pending = h.brain.lookup('ENTC intake');
  assert.notEqual(h.brain.snapshot().turnId, openingId); await pending;
  h.brain.dispose(); h.brain.audio('late'); h.brain.output('late');
  assert.deepEqual(h.audio, []); assert.deepEqual(h.text, []);
});

test('static fallback presentation never appends candidate values to uncertainty', () => {
  assert.doesNotMatch(knowledgeDisplay({ status: 'conflict', canonicalAnswer: '9999' }), /9999/);
  assert.equal(knowledgeDisplay({ status: 'needs_clarification', clarification: 'Which course?' }), 'Which course?');
});
