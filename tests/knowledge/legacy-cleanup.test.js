import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { programmeOptions } from '../../client/src/voice/programmePresentation.js';
const root = new URL('../../', import.meta.url);
const read = name => fs.readFile(new URL(name, root), 'utf8');

test('obsolete static knowledge and telephone factual agent files are retired', async () => {
  for (const name of ['server/knowledge/svpcetAdmissions2026.js','server/routes/website.js','server/routes/telephony.js']) {
    await assert.rejects(fs.access(new URL(name, root)));
  }
  assert.doesNotMatch(await read('server/services/gemini.js'), /runTelephoneAgent|BASE_INSTRUCTIONS/);
  assert.match(await read('server/services/gemini.js'), /export async function extractApplicationDocuments/);
});
test('production import graph has no alternate factual database or diagnostic speech path', async () => {
  const seen = new Set();
  async function visit(name) {
    if (seen.has(name)) return; seen.add(name);
    const content = await read(name);
    assert.doesNotMatch(content, /get_website_content|svpcetAdmissions2026|PROMPT_TEXT|BASE_INSTRUCTIONS|not available in the PDF/);
    for (const match of content.matchAll(/(?:from\s*|import\s*)['"](\.[^'"]+)['"]/g)) {
      const child = path.posix.normalize(path.posix.join(path.posix.dirname(name),match[1]));
      if (/\.(js|jsx)$/.test(child)) await visit(child);
    }
  }
  await visit('server/app.js'); await visit('client/src/App.jsx');
  assert.ok(seen.has('server/knowledge/service/queryKnowledge.js'));
  assert.ok(seen.has('client/src/hooks/useVerifiedKnowledge.js'));
  assert.ok(![...seen].some(name => /facts\/stage6|evidenceGate|spokenNormalization/.test(name)));
});
test('programme presentation accepts only centrally verified evidence and never substitutes old values', () => {
  const fact={type:'sanctioned_intake',program:'future_programme',programmeName:'Future programme',branchName:'Future branch',academicYear:'2030-31',assertionId:'fact',evidenceIds:['evidence'],value:{sanctioned_intake:17}};
  assert.equal(programmeOptions({status:'ok',facts:[fact]})[0].intake,17);
  assert.equal(programmeOptions({status:'ok',facts:[fact]})[0].academicYear,'2030-31');
  for(const status of ['conflict','low_confidence','historical_only','restricted','not_found','service_unavailable','needs_clarification'])assert.deepEqual(programmeOptions({status,facts:[fact]}),[]);
  assert.deepEqual(programmeOptions({status:'ok',facts:[{...fact,evidenceIds:[]}]}),[]);
});
test('retired endpoints return 410 and the staff policy is the active behavior-only policy', async t => {
  const {default:app} = await import('../../server/app.js');
  const server=app.listen(0,'127.0.0.1'); await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
  const base='http://127.0.0.1:'+server.address().port;
  for(const endpoint of ['/api/website/context','/api/website/programs','/api/telephony/voice'])assert.equal((await fetch(base+endpoint)).status,410);
  const response=await fetch(base+'/api/session/policy');assert.equal(response.status,200);
  const policy=await response.json();assert.match(policy.instructions,/query_svpcet_knowledge/);
  assert.doesNotMatch(JSON.stringify(policy),/get_website_content|access_token|159000|0417424210|₹/);
});
test('live sessions append verified knowledge to the behaviour policy and degrade to the policy alone',async()=>{
  const {sessionInstructionsFor,instructionsFor}=await import('../../server/routes/session.js');
  const withFacts=await sessionInstructionsFor({knowledge:{sessionKnowledge:async()=>'## Source: Facts\nNAAC grade A.'}});
  assert.ok(withFacts.startsWith(instructionsFor()));assert.match(withFacts,/# Verified SVPCET knowledge[\s\S]*NAAC grade A\./);
  assert.equal(await sessionInstructionsFor({knowledge:{sessionKnowledge:async()=>{throw new Error('database offline');}}}),instructionsFor());
});
