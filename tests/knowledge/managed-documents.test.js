import test from 'node:test';
import assert from 'node:assert/strict';
import {createManagedKnowledge} from '../../server/knowledge/managed/service.js';
import {createBrowserKnowledge} from '../../client/src/voice/browserKnowledge.js';
import {needsKnowledgeReceipt} from '../../client/src/voice/knowledgeReceipt.js';
import {normalizeKnowledgeQuery} from '../../server/knowledge/normalization/normalizeQuery.js';
import {signAnswer,readAnswer,verifySpeech} from '../../server/knowledge/managed/grounding.js';
import {PDFDocument,StandardFonts} from 'pdf-lib';
import {extractPdf} from '../../server/knowledge/ingestion/extractPdf.js';

function fixture(){
 const map=new Map();let fail=false;
 const repository={list:async()=>structuredClone([...map.values()]),get:async id=>structuredClone(map.get(id)||null),
  save:async(r,rev=null)=>{const old=map.get(r.id);if((old?.revision??null)!==rev)throw Object.assign(Error('Conflict'),{status:409});
   const next=structuredClone({...r,revision:(rev||0)+1});map.set(r.id,next);return next;}};
 const service=createManagedKnowledge({repository,env:{GEMINI_API_KEY:'test',KNOWLEDGE_EMBEDDING_DIMENSION:'128'},
  embed:async()=>{if(fail)throw Error('Provider unavailable');return {values:Array(128).fill(0.1)};},
  model:async(_instruction,data)=>({status:'answer',excerpts:[{id:data.passages[0].id,quote:data.passages[0].text}]})});
 return {service,repository,setFail:v=>fail=v};
}
const draft={title:'Library hours',text:'The library opens at 9 AM and closes at 5 PM.',academicYear:'2026-27',scope:'All students'};
test('draft is private; publish creates searchable evidence; failed replacement keeps last good answer; withdraw removes it',async()=>{
 const {service,setFail}=fixture();let record=await service.saveDraft(draft);
 assert.equal(await service.query('library hours'),null);
 record=await service.publish(record.id,record.revision,'admin');
 let answer=await service.query('library hours');assert.match(answer.canonicalAnswer,/9 AM/);assert.ok(answer.evidence[0].sourceVersionId);
 record=await service.saveDraft({...draft,text:'The library opens at 10 AM and closes at 6 PM.'},{id:record.id,revision:record.revision});
 setFail(true);await assert.rejects(service.publish(record.id,record.revision,'admin'));
 setFail(false);answer=await service.query('library hours');assert.match(answer.canonicalAnswer,/9 AM/);
 record=await service.publish(record.id,record.revision,'admin');answer=await service.query('library hours');assert.match(answer.canonicalAnswer,/10 AM/);
 await service.withdraw(record.id,record.revision);assert.equal(await service.query('library hours'),null);
});
test('stale revision cannot overwrite another administrator edit',async()=>{
 const {service}=fixture();const r=await service.saveDraft(draft);await service.saveDraft({...draft,title:'Updated'},{id:r.id,revision:r.revision});
 await assert.rejects(service.saveDraft(draft,{id:r.id,revision:r.revision}),e=>e.status===409);
});
test('only verbatim evidence may become an uploaded answer',async()=>{
 const {service,repository}=fixture();let r=await service.saveDraft(draft);await service.publish(r.id,r.revision,'admin');
 const bad=createManagedKnowledge({repository,env:{GEMINI_API_KEY:'test',KNOWLEDGE_EMBEDDING_DIMENSION:'128'},
  embed:async()=>({values:Array(128).fill(0.1)}),model:async(_i,data)=>({status:'answer',excerpts:[{id:data.passages[0].id,quote:'Invented hours until midnight.'}]})});
 await assert.rejects(bad.query('library hours'),/verify/);
});
test('expired and different-year uploads are not used for current answers',async()=>{
 const {service}=fixture();let r=await service.saveDraft({...draft,academicYear:'2025-26'});await service.publish(r.id,r.revision,'admin');
 assert.equal(await service.query('library hours'),null);
 assert.equal((await service.query('library hours for 2025-26')).evidence[0].academicYear,'2025-26');
 await assert.rejects(service.publish((await service.saveDraft({...draft,expiresOn:'2020-01-01'})).id,1,'admin'),/expired/);
});
test('college follow-ups and campus questions require evidence without special wording',()=>{
 for(const q of ['हां।','First year','OBC girls','What about the total?','IT branch ke liye','What events are happening tomorrow?'])
  assert.equal(needsKnowledgeReceipt(q,{lastIntent:'eligibility'},false),true,q);
 assert.equal(needsKnowledgeReceipt('Thanks'),false);
 const r=normalizeKnowledgeQuery({text:'हां।',context:{program:'btech',lastIntent:'eligibility'},activeAcademicYear:'2026-27'});
 assert.equal(r.intent,'eligibility');
 assert.equal(normalizeKnowledgeQuery({text:'हॉस्टल में क्या सुविधाएं हैं?',activeAcademicYear:'2026-27'}).intent,'hostel');
});
test('speech is held until validation, wrong answer audio is discarded, approved fallback used',async()=>{
 const audio=[],text=[],fallback=[];
 const brain=createBrowserKnowledge({query:async()=>({status:'ok',canonicalAnswer:'The fee is 159000.',updatedContext:{lastIntent:'fee'}}),
  display:s=>text.push(s),release:s=>audio.push(s),clearPlayback(){},validateOutput:async()=>({ok:false}),onFallback:s=>fallback.push(s)});
 brain.input('fee?');await brain.lookup('fee?');brain.toolResponseSent(brain.snapshot().turnId);
 brain.output('The fee is 1.');brain.audio('wrong audio');assert.deepEqual(audio,[]);
 await brain.complete();assert.deepEqual(audio,[]);assert.deepEqual(text,['The fee is 159000.']);assert.deepEqual(fallback,text);brain.dispose();
});
test('interruption while validating discards the old answer',async()=>{
 let resolve;const audio=[];const brain=createBrowserKnowledge({query:async()=>({status:'ok',canonicalAnswer:'Approved.'}),
 display(){},release:s=>audio.push(s),clearPlayback(){},validateOutput:()=>new Promise(r=>resolve=r)});
 brain.input('fee?');await brain.lookup('fee?');brain.toolResponseSent(brain.snapshot().turnId);brain.audio('old');
 const result=brain.complete();brain.interrupt();resolve({ok:true});assert.equal(await result,false);assert.deepEqual(audio,[]);brain.dispose();
});
test('backend unavailable result preserves question context',async()=>{
 let count=0;const brain=createBrowserKnowledge({query:async()=>++count===1?{status:'ok',canonicalAnswer:'Fee',updatedContext:{program:'btech',lastIntent:'fee'}}:{status:'service_unavailable',updatedContext:{}},
 display(){},release(){},clearPlayback(){}});
 await brain.lookup('fee');brain.toolResponseSent(brain.snapshot().turnId);brain.complete();brain.input('total?');await brain.lookup('total?');
 assert.equal(brain.snapshot().context.lastIntent,'fee');brain.dispose();
});
test('receipts reject tampering and exact approved speech needs no model call',async()=>{
 const receipt=signAnswer({status:'ok',canonicalAnswer:'The library closes at 5 PM.'});
 assert.match(readAnswer(receipt).text,/5 PM/);assert.throws(()=>readAnswer(receipt+'x'));
 assert.deepEqual(await verifySpeech(receipt,'The library closes at 5 PM.',{model:()=>{throw Error('unneeded')}}),{ok:true});
});
test('numeric punctuation changes cannot bypass speech verification',async()=>{
 let checked=false;const receipt=signAnswer({status:'ok',canonicalAnswer:'The fee is 159.000.'});
 const result=await verifySpeech(receipt,'The fee is 159000.',{model:async()=>{checked=true;return {ok:false};}});
 assert.equal(checked,true);assert.equal(result.ok,false);
});
test('short native PDF and blank page can be extracted successfully',async()=>{
 const d=await PDFDocument.create(),font=await d.embedFont(StandardFonts.Helvetica);d.addPage().drawText('Library closes at 5 PM.',{font,x:50,y:700,size:12});d.addPage();
 const r=await extractPdf(Buffer.from(await d.save()));assert.equal(r.status,'succeeded');assert.equal(r.pages[1].extractionStatus,'blank');
});
