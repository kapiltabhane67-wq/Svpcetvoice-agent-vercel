import test from 'node:test';
import assert from 'node:assert/strict';
import {createBrowserKnowledge,knowledgeDisplay} from '../../client/src/voice/browserKnowledge.js';
import {needsKnowledgeReceipt} from '../../client/src/voice/knowledgeReceipt.js';
import {signAnswer,verifySpeech,approvedText} from '../../server/knowledge/managed/grounding.js';
import {structuredModel} from '../../server/knowledge/managed/model.js';

function controller(validateOutput){
 const displayed=[],audio=[];
 const brain=createBrowserKnowledge({query:async question=>({status:'ok',canonicalAnswer:question,speechReceipt:signAnswer({status:'ok',canonicalAnswer:question})}),
 display:t=>displayed.push(t),release:t=>audio.push(t),clearPlayback(){},validateOutput});
 return {brain,displayed,audio};
}
test('all same-turn evidence is available to verification and fallback',async()=>{
 let approved;const {brain,displayed}=controller(async a=>{approved=a;return {ok:false};});
 brain.input('fees and library hours');await brain.lookup('Fee: 100 rupees.');await brain.lookup('Library: 9 AM to 5 PM.');
 brain.toolResponseSent(brain.snapshot().turnId);brain.output('Both answers');await brain.complete();
 assert.equal(approved.speechReceipts.length,2);assert.match(approved.approvedAnswer,/100/);assert.match(approved.approvedAnswer,/5 PM/);
 assert.match(displayed[0],/100/);assert.match(displayed[0],/5 PM/);brain.dispose();
});
test('correction replaces same-turn evidence and the next turn starts fresh',async()=>{
 const seen=[];const {brain}=controller(async a=>{seen.push(a);return {ok:true};});
 brain.input('Actually MCA not BTech');await brain.lookup('BTech fee: 100.');await brain.lookup('MCA fee: 200.',{replacePreviousAnswers:true});
 brain.toolResponseSent(brain.snapshot().turnId);brain.output('MCA fee: 200.');await brain.complete();
 assert.doesNotMatch(seen[0].approvedAnswer,/BTech/);
 brain.input('Now library');await brain.lookup('Library: 5 PM.');brain.toolResponseSent(brain.snapshot().turnId);brain.output('Library: 5 PM.');await brain.complete();
 assert.doesNotMatch(seen[1].approvedAnswer,/MCA/);brain.dispose();
});
test('combined verification authenticates every receipt and includes partial uncertainty',async()=>{
 const receipts=[signAnswer({status:'ok',canonicalAnswer:'The fee is 100.'}),signAnswer({status:'not_found'})];
 let received;const r=await verifySpeech(receipts,'Fee is 100; library hours are unavailable.',{model:async(_p,data)=>{received=data;return {ok:true};}});
 assert.equal(r.ok,true);assert.equal(received.answers.length,2);assert.equal(received.answers[1].status,'not_found');
 await assert.rejects(verifySpeech([receipts[0],receipts[1]+'x'],'test'));
 await assert.rejects(verifySpeech([],'test'));
});
test('language commands and general definitions do not require college facts; mixed factual requests still do',()=>{
 for(const text of ['Please speak Hindi','Can you reply in English','Hindi mein bolo','हिंदी में बोलो','Switch to Hinglish','What is an engineering degree?','Actually forget that. What is an engineering degree?'])assert.equal(needsKnowledgeReceipt(text),false,text);
 for(const text of ['Speak Hindi and tell me the fees','Hindi mein college ki fees batao','What is the SVPCET engineering degree fee?','Aur Saturday ko?','IT ke liye?'])assert.equal(needsKnowledgeReceipt(text,{lastIntent:'fee'}),true,text);
 assert.equal(needsKnowledgeReceipt('हां।',{lastIntent:'eligibility'},true),true);
});
test('provider quota is distinguished from missing college information',async()=>{
 await assert.rejects(structuredModel('test',{}, {env:{GEMINI_API_KEY:'test'},fetchImpl:async()=>({ok:false,status:429})}),e=>e.code==='KNOWLEDGE_MODEL_RATE_LIMITED');
 const answer={status:'service_unavailable',warnings:[{code:'KNOWLEDGE_MODEL_RATE_LIMITED'}]};
 assert.match(approvedText(answer),/request limit/);assert.equal(knowledgeDisplay(answer),approvedText(answer));
});
