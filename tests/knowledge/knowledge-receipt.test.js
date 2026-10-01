import test from 'node:test';
import assert from 'node:assert/strict';
import {needsKnowledgeReceipt} from '../../client/src/voice/knowledgeReceipt.js';
import {createBrowserKnowledge} from '../../client/src/voice/browserKnowledge.js';

for(const q of ['Tell me about DSY.','What is the BCA fee?','Maine BCA kiya hai, engineering DSY mein kya admission mil sakta hai?',
  'हां, मैंने BCA किया है और इंजीनियरिंग में डायरेक्ट सेकंड ईयर एडमिशन ले सकता हूं क्या?',
  'Which documents are needed?','College placement support batao','Haan, isi eligibility ko samjhao'])test(`factual receipt required: ${q}`,()=>assert.equal(needsKnowledgeReceipt(q),true));
for(const q of ['Hey, talk to me','I feel confused, help me choose','I like coding but maths is hard','Thanks, ab normal baat karte hain, college information nahi chahiye','थोड़ा धीरे बोलो'])test(`ordinary conversation remains free: ${q}`,()=>assert.equal(needsKnowledgeReceipt(q),false));
function setup(options={}) {
  const audio=[],text=[],repairs=[],blocked=[];
  const brain=createBrowserKnowledge({query:async()=>({status:'ok',canonicalAnswer:'Source-approved answer.',updatedContext:{program:'btech',lastIntent:'eligibility'}}),
    release:x=>audio.push(x),display:x=>text.push(x),clearPlayback(){},onMissingReceipt:x=>repairs.push(x),onBlocked:()=>blocked.push(true),...options});
  return {brain,audio,text,repairs,blocked};
}
test('skipped lookup cannot speak a factual draft; one repair can retrieve and continue',async()=>{
  const h=setup();h.brain.input('Tell me about DSY.');h.brain.audio('unsafe');h.brain.output('Generic college facts');
  assert.equal(h.brain.complete(),false);assert.deepEqual(h.audio,[]);assert.deepEqual(h.text,[]);assert.equal(h.repairs.length,1);
  await h.brain.lookup('Tell me about DSY.');h.brain.toolResponseSent(h.brain.snapshot().turnId);
  h.brain.audio('verified');h.brain.output('Source-approved answer.');assert.equal(h.brain.complete(),true);
  assert.deepEqual(h.audio,['verified']);assert.deepEqual(h.text,['Source-approved answer.']);h.brain.dispose();
});
test('repeated skipped retrieval fails visibly once at its deadline, never loops',async()=>{
  const h=setup({timeoutMs:15});h.brain.input('What is the fee?');h.brain.complete();h.brain.output('Unverified again');h.brain.complete();h.brain.complete();
  await new Promise(r=>setTimeout(r,30));
  assert.equal(h.repairs.length,1);assert.equal(h.blocked.length,1);assert.deepEqual(h.audio,[]);h.brain.dispose();
});

test('repair starts on unverified streaming output, without waiting for a long draft to finish',async()=>{
  const h=setup({repairGraceMs:1});h.brain.input('Tell me about DSY.');h.brain.audio('unsafe');
  await new Promise(r=>setTimeout(r,10));assert.equal(h.repairs.length,1);assert.deepEqual(h.audio,[]);
  h.brain.complete();assert.equal(h.blocked.length,0);
  await h.brain.lookup('Tell me about DSY.');h.brain.toolResponseSent(h.brain.snapshot().turnId);
  h.brain.audio('verified');assert.equal(h.brain.complete(),true);h.brain.dispose();
});

test('a prompt native lookup cancels draft repair before it interrupts the provider',async()=>{
  const h=setup({repairGraceMs:5});h.brain.input('Tell me about DSY.');h.brain.output('Let me check.');
  await h.brain.lookup('Tell me about DSY.');h.brain.toolResponseSent(h.brain.snapshot().turnId);
  await new Promise(r=>setTimeout(r,15));assert.deepEqual(h.repairs,[]);h.brain.dispose();
});
test('silent provider after repair has a deadline, not an endless waiting state',async()=>{
  const h=setup({timeoutMs:15});h.brain.input('What is the fee?');h.brain.complete();
  await new Promise(r=>setTimeout(r,30));assert.equal(h.blocked.length,1);h.brain.dispose();
});
test('new user turn cancels the previous repair deadline and can chat immediately',async()=>{
  const h=setup({timeoutMs:15});h.brain.input('What is the fee?');h.brain.complete();h.brain.interrupt();h.brain.input('Actually just talk to me');
  h.brain.audio('ordinary');h.brain.complete();await new Promise(r=>setTimeout(r,30));
  assert.deepEqual(h.audio,['ordinary']);assert.deepEqual(h.blocked,[]);h.brain.dispose();
});
test('operational response without a knowledge lookup cannot unlock factual speech',()=>{
  const h=setup();h.brain.input('What is the fee?');assert.equal(h.brain.toolResponseSent(h.brain.snapshot().turnId),false);
  h.brain.audio('unsafe');assert.deepEqual(h.audio,[]);h.brain.dispose();
});
test('provider interruption during repair does not erase the receipt guard; actual new input replaces it',()=>{
  const h=setup();h.brain.input('What is the fee?');h.brain.complete();h.brain.interrupt({preserveRepair:true});
  h.brain.audio('still unsafe');assert.deepEqual(h.audio,[]);
  h.brain.input('Actually just talk to me');h.brain.audio('ordinary');assert.deepEqual(h.audio,['ordinary']);h.brain.dispose();
});
