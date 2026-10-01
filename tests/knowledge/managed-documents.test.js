import test from 'node:test';
import assert from 'node:assert/strict';
import {createManagedKnowledge,chunksFor} from '../../server/knowledge/managed/service.js';
import {createBrowserKnowledge} from '../../client/src/voice/browserKnowledge.js';
import {normalizeKnowledgeQuery} from '../../server/knowledge/normalization/normalizeQuery.js';
import {PDFDocument,StandardFonts} from 'pdf-lib';
import {extractPdf} from '../../server/knowledge/ingestion/extractPdf.js';

function fixture(){
 const map=new Map();let fail=false;
 const repository={list:async()=>structuredClone([...map.values()]),get:async id=>structuredClone(map.get(id)||null),
  save:async(r,rev=null)=>{const old=map.get(r.id);if((old?.revision??null)!==rev)throw Object.assign(Error('Conflict'),{status:409});
   const next=structuredClone({...r,revision:(rev||0)+1});map.set(r.id,next);return next;}};
 const service=createManagedKnowledge({repository,env:{GEMINI_API_KEY:'test',KNOWLEDGE_EMBEDDING_DIMENSION:'128'},
  embed:async()=>{if(fail)throw Error('Provider unavailable');return {values:Array(128).fill(0.1)};}});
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
test('unrelated questions below the relevance threshold fall through to the central service',async()=>{
 const {repository}=fixture();
 const orthogonal=createManagedKnowledge({repository,env:{GEMINI_API_KEY:'test',KNOWLEDGE_EMBEDDING_DIMENSION:'128'},
  embed:async({task})=>({values:Array.from({length:128},(_,i)=>(task==='query')===(i%2===0)?1:0)})});
 const r=await orthogonal.saveDraft(draft);await orthogonal.publish(r.id,r.revision,'admin');
 assert.equal(await orthogonal.query('weather in Delhi'),null);
});
test('markdown sections become self-contained passages that keep their heading',()=>{
 const long='## Fees\n'+'Row of fee data.\n'.repeat(200);
 const chunks=chunksFor('# Title\n\n## Hostel\nCapacity 450.\n\n'+long);
 assert.match(chunks[0].text,/^## Hostel\nCapacity 450\./,'a title-only heading is not a passage');
 assert.ok(chunks.length>3);assert.ok(chunks.slice(1).every(c=>c.text.startsWith('## Fees')));
});
test('expired and different-year uploads are not used for current answers',async()=>{
 const {service}=fixture();let r=await service.saveDraft({...draft,academicYear:'2025-26'});await service.publish(r.id,r.revision,'admin');
 assert.equal(await service.query('library hours'),null);
 assert.equal((await service.query('library hours for 2025-26')).evidence[0].academicYear,'2025-26');
 await assert.rejects(service.publish((await service.saveDraft({...draft,expiresOn:'2020-01-01'})).id,1,'admin'),/expired/);
});
test('Hindi follow-ups and questions resolve to their college topic',()=>{
 const r=normalizeKnowledgeQuery({text:'हां।',context:{program:'btech',lastIntent:'eligibility'},activeAcademicYear:'2026-27'});
 assert.equal(r.intent,'eligibility');
 assert.equal(normalizeKnowledgeQuery({text:'हॉस्टल में क्या सुविधाएं हैं?',activeAcademicYear:'2026-27'}).intent,'hostel');
});
test('backend unavailable result preserves question context',async()=>{
 let count=0;const brain=createBrowserKnowledge({query:async()=>++count===1?{status:'ok',canonicalAnswer:'Fee',updatedContext:{program:'btech',lastIntent:'fee'}}:{status:'service_unavailable',updatedContext:{}},
 display(){},release(){},clearPlayback(){}});
 await brain.lookup('fee');brain.toolResponseSent(brain.snapshot().turnId);brain.complete();brain.input('total?');await brain.lookup('total?');
 assert.equal(brain.snapshot().context.lastIntent,'fee');brain.dispose();
});
test('short native PDF and blank page can be extracted successfully',async()=>{
 const d=await PDFDocument.create(),font=await d.embedFont(StandardFonts.Helvetica);d.addPage().drawText('Library closes at 5 PM.',{font,x:50,y:700,size:12});d.addPage();
 const r=await extractPdf(Buffer.from(await d.save()));assert.equal(r.status,'succeeded');assert.equal(r.pages[1].extractionStatus,'blank');
});
test('voice sessions carry current published documents only, within the size limit',async()=>{
 const {service}=fixture();
 const current=await service.saveDraft({...draft,title:'Current facts',text:'The library closes at 6:30 PM.'});await service.publish(current.id,current.revision,'admin');
 const old=await service.saveDraft({...draft,title:'Old facts',academicYear:'2024-25',text:'Old library hours were 5 PM.'});await service.publish(old.id,old.revision,'admin');
 await service.saveDraft({...draft,title:'Unpublished draft',text:'Draft text must stay private.'});
 const text=await service.sessionKnowledge();
 assert.match(text,/Current facts/);assert.match(text,/6:30 PM/);
 assert.doesNotMatch(text,/Old library hours|Draft text/);
 assert.equal(await service.sessionKnowledge({maxChars:10}),'');
});
