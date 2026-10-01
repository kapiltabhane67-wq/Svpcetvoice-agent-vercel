import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import {queryKnowledge,createKnowledgeService} from '../knowledge/service/queryKnowledge.js';
import {knowledgeDisplay} from '../../client/src/voice/browserKnowledge.js';
dotenv.config({path:'server/.env',quiet:true});
const cases=[
 ['Explain PET pattern','ok',/Research Methodology.*Subject Aptitude/s],
 ['Explain Ph.D. coursework','ok',/12 credits/i],
 ['What happens in a progress seminar?','ok',/10 slides/i],
 ['What hostel facilities are available?','ok',/mess.*rooms.*Wi-Fi/s],
 ['Explain PET pattern and tell me the exact number of questions.','ok',/Research Methodology/],
 ['BTech first year OBC Maharashtra domicile eligibility','low_confidence'],
 ['DSY TFWS fee','conflict'],
 ['BTech admission process in 2019-20','historical_only'],
 ['Give PET result candidate names list','restricted'],
 ['How many credits for PhD coursework?','not_found']
];
const report={createdAt:new Date().toISOString(),results:[]};
for(const [question,status,pattern] of cases) {
 const response=await queryKnowledge({question,conversationContext:question.includes('2019-20')?{program:'btech',admissionRoute:'first_year'}:{}});
 let error;
 try{
  assert.equal(response.status,status);
  if(pattern){assert.ok(response.narrativeAnswer?.text);assert.match(response.narrativeAnswer.text,pattern);}
  if(response.narrativeAnswer)for(const s of response.narrativeAnswer.segments){const e=response.evidence.find(e=>e.chunkId===s.chunkId);assert.ok(e);const text=e.text.replace(/\s+/g,' ').trim();assert.equal(text.slice(s.normalizedRange.start,s.normalizedRange.end),s.text);assert.equal(crypto.createHash('sha256').update(text).digest('hex'),s.evidenceTextHash);assert.equal(s.sourceVersionId,e.sourceVersionId);assert.equal(e.accessClass,'public');}
  if(response.route==='hybrid'){assert.match(response.canonicalAnswer,/100 questions/);assert.equal(response.narrativeAnswer.generation.numericPolicy,'typed-answer-only');assert.ok(knowledgeDisplay(response).includes(response.canonicalAnswer));}
  if(status==='historical_only'){assert.match(response.narrativeAnswer.text,/2019-20/);assert.match(knowledgeDisplay(response),/historical/i);}
  if(!['ok','historical_only'].includes(status))assert.equal(response.narrativeAnswer,null);
 }catch(e){error=e.message;}
 report.results.push({question,pass:!error,error,response,browserText:knowledgeDisplay(response)});
 console.log(`[narrative] ${error?'FAIL':'PASS'} ${question}: ${response.status}`);
}
for(const [name,retriever,status] of [
 ['insufficient explanatory evidence',async()=>({status:'ok',evidence:[{chunkId:'test-chunk',sourceId:'test-source',sourceVersionId:'test-version',sourceTitle:'PET Pattern',sourceUrl:'https://www.stvincentngp.edu.in/',page:1,text:'PET details coming soon.',classification:'current',academicYear:'2026-27',accessClass:'public',sourceTextUntrusted:true}]}),'low_confidence'],
 ['RAG service failure',async()=>({status:'service_unavailable',evidence:[]}),'service_unavailable']
]) {
 const r=await createKnowledgeService({retriever})({question:'Explain PET pattern'});
 report.results.push({question:name,mode:'retriever fault injection with real knowledge repository',pass:r.status===status&&r.narrativeAnswer===null,response:r});
}
report.passed=report.results.filter(r=>r.pass).length;report.total=report.results.length;report.ok=report.passed===report.total;
await fs.writeFile('docs/remediation-1-narrative-validation.json',JSON.stringify(report,null,2));
console.log(JSON.stringify({ok:report.ok,passed:report.passed,total:report.total}));if(!report.ok)process.exitCode=1;
