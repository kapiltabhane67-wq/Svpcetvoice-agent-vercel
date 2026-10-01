import dotenv from 'dotenv';
import fs from 'node:fs/promises';
import {queryKnowledge} from '../knowledge/service/queryKnowledge.js';
dotenv.config({path:'server/.env'});
const report={mode:'Read-only connected knowledge service; no applicant/source writes',checkedAt:new Date().toISOString(),turns:[],pass:true};
let context={};
for(const [question,program,qualification,intent] of [
  ['Tell me about DSY.','btech',null,'admission_overview'],
  ['I completed BCA and want engineering Direct Second Year admission. Can I get admission?','btech','bca','eligibility'],
  ['IT','btech','bca','eligibility'],
  ['simple explanation of Direct Second Year BTech in IT eligibility for BCA applicant','btech','bca','eligibility'],
  ['Explain DSY BTech eligibility simplified for BCA applicants','btech','bca','eligibility'],
  ['yes','btech','bca','eligibility'],
  ['What is the published full fee for open category?','btech','bca','fee'],
  ['Actually MCA eligibility after completing BCA','mca','bca','eligibility'],
  ['eligibility criteria for MCA program with BCA qualification','mca','bca','eligibility'],
  ['What is the published full fee?','mca','bca','fee'],
  ['Actually after completing BTech in CSE I want MBA eligibility','mba','btech','eligibility'],
  ['What hostel facilities are available?','mba','btech','hostel'],
  ['List all college courses','mba','btech','programme'],
  ['Start over. Tell me about DSY.','btech',null,'admission_overview']
]){
  const r=await queryKnowledge({question,conversationContext:context});context=r.updatedContext;
  const pass=r.status==='ok'&&context.program===program&&context.qualification===qualification&&r.intent===intent&&r.missing.length===0;
  const turn={question,status:r.status,intent:r.intent,context,missing:r.missing,ambiguities:r.ambiguities,answer:r.canonicalAnswer||r.narrativeAnswer?.text,
    assessment:r.qualificationAssessment,sources:r.evidence.map(e=>({title:e.sourceTitle,page:e.page,year:e.academicYear})),latencyMs:r.latencyMs,pass};
  report.turns.push(turn);report.pass&&=pass;console.log(JSON.stringify(turn));
}
await fs.writeFile('docs/conversation-progress-database.json',JSON.stringify(report,null,2));
if(!report.pass)process.exitCode=1;
