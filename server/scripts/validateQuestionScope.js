// Read-only live database regression. No source ingestion or applicant writes.
import dotenv from 'dotenv';
import fs from 'node:fs/promises';
import {queryKnowledge} from '../knowledge/service/queryKnowledge.js';
dotenv.config({path:'server/.env'});
const dsy={program:'btech',admissionRoute:'direct_second_year',branch:'computer_science_engineering',category:'open',academicYear:'2026-27'};
const cases=[
 ['catalogue_plain','What B.Tech courses are available?',{},'ok'],
 ['catalogue_dsy','What courses are available for B.Tech Direct Second Year admission?',dsy,'ok'],
 ['catalogue_followup','courses bata specific',{...dsy,lastIntent:'admission_process'},'ok'],
 ['all_courses','List all college courses',dsy,'ok'],
 ['dsy_intake','What is the sanctioned intake?',dsy,'not_found'],
 ['dsy_vacancies','What seats are available now?',dsy,'not_found'],
 ['firstyear_fee','What is the published full fee?',{...dsy,admissionRoute:'first_year'},'ok'],
 ['dsy_fee','What is the published full fee?',dsy,'ok'],
 ['dsy_tfws_conflict','What is the fee?',{...dsy,category:'tfws'},'conflict'],
 ['documents_dsy','Which documents are needed?',dsy],
 ['eligibility_dsy','What are the eligibility criteria?',dsy],
 ['entrance_dsy','Which entrance exam is required?',dsy],
 ['process_dsy','Explain B.Tech Direct Second Year admission',dsy],
 ['hostel','What hostel facilities are available?',dsy],
 ['hostel_fee','What is the hostel fee?',dsy],
 ['contact','What is the admission office contact?',dsy,'ok'],
 ['placements','What placement support does the college provide?',dsy],
 ['placement_metric','What is the highest placement package?',dsy,'not_found'],
 ['transport','Does the college provide bus transport?',dsy],
 ['bus_fee','What is the bus fee?',dsy,'not_found'],
 ['facilities','What campus facilities are available?',dsy],
 ['unknown_pool','What is the exact depth of the hostel swimming pool?',dsy],
 ['scholarship','Explain the scholarship application procedure',dsy],
 ['cutoff','What is the CSE cutoff?',dsy],
 ['duration','What is the course duration?',dsy],
 ['deadline','What is the admission deadline?',dsy],
 ['correction','Actually MCA courses',dsy,'ok'],
 ['reset','Start over. What courses are available?',dsy,'ok']
];
const results=[];
for(let i=0;i<cases.length;i+=3) {
  await Promise.all(cases.slice(i,i+3).map(async([id,question,conversationContext,expected])=>{
    const r=await queryKnowledge({question,conversationContext});
    const answer=r.canonicalAnswer||r.narrativeAnswer?.text||null;
    const pass=(!expected||r.status===expected)&&r.status!=='service_unavailable'
      && !(r.status==='ok'&&answer?.endsWith('(Information Technology) B.E.'));
    const item={id,question,status:r.status,intent:r.intent,pass,expected,answer,scope:r.answerScope,context:r.updatedContext,
      factCount:r.facts.length,sources:r.evidence.map(e=>({title:e.sourceTitle,page:e.page,year:e.academicYear})),warnings:r.warnings,latencyMs:r.latencyMs};
    results.push(item);console.log(JSON.stringify({id,status:r.status,intent:r.intent,pass,facts:r.facts.length,answer}));
  }));
}
const catalogues=results.filter(r=>['catalogue_plain','catalogue_dsy','catalogue_followup'].includes(r.id));
const catalogueParity=catalogues.length===3&&catalogues.every(r=>r.factCount===catalogues[0].factCount&&r.factCount>1);
const report={checkedAt:new Date().toISOString(),mode:'Read-only connected college database; observational cases without expected status are coverage probes, not full semantic certification.',catalogueParity,pass:catalogueParity&&results.every(r=>r.pass),results};
await fs.writeFile('docs/question-scope-validation.json',JSON.stringify(report,null,2));
if(!report.pass)process.exitCode=1;
