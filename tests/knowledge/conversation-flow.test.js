import test from 'node:test';
import assert from 'node:assert/strict';
import {createBrowserKnowledge} from '../../client/src/voice/browserKnowledge.js';

function controller(query=async question=>({status:'ok',canonicalAnswer:question})){
 const displayed=[],audio=[];let cleared=0;
 const brain=createBrowserKnowledge({query,display:t=>displayed.push(t),release:t=>audio.push(t),clearPlayback:()=>cleared++});
 return {brain,displayed,audio,cleared:()=>cleared};
}
test('small talk of any wording is spoken immediately without a lookup',()=>{
 const {brain,audio}=controller(()=>assert.fail('small talk must not trigger a lookup'));
 for(const text of ["Bro, what's your name?","I say, what's your name?",'Who made you?','Hello.']){
  brain.input(text);brain.audio(text);brain.output('reply');assert.equal(brain.complete(),true);
 }
 assert.equal(audio.length,4);brain.dispose();
});
test('an acknowledgement before a lookup keeps playing and the grounded answer follows the tool result',async()=>{
 const {brain,audio,cleared}=controller();
 brain.input('What is the MBA fee?');brain.audio('Sure, let me check.');brain.complete();
 const before=cleared();const pending=brain.lookup('MBA fee');
 assert.equal(cleared(),before,'the acknowledgement must not be cut off');
 brain.audio('ungrounded draft');assert.deepEqual(audio,['Sure, let me check.']);
 const response=await pending;assert.equal(response.approvedAnswer,'MBA fee');
 assert.equal(brain.toolResponseSent(brain.snapshot().turnId),true);
 brain.audio('grounded answer');assert.deepEqual(audio,['Sure, let me check.','grounded answer']);brain.dispose();
});
test('a barge-in stops playback and the next turn starts fresh',async()=>{
 const {brain,audio,cleared}=controller();
 brain.input('fees');await brain.lookup('BTech fee');brain.toolResponseSent(brain.snapshot().turnId);brain.audio('answer');
 const before=cleared();brain.interrupt();assert.ok(cleared()>before);
 brain.audio('stale');assert.deepEqual(audio,['answer']);
 brain.input('hostel');brain.audio('new reply');assert.deepEqual(audio,['answer','new reply']);brain.dispose();
});
