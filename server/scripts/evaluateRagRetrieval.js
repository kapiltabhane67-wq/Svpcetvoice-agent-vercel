import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { getKnowledgeDatabase } from '../db/knowledge.js';
import { retrieveEvidence } from '../knowledge/rag/retriever.js';
import { getKnowledgeConfig } from '../config/knowledge.js';

dotenv.config({path:path.join(path.dirname(fileURLToPath(import.meta.url)),'..','.env')});
const database=getKnowledgeDatabase();
const year=getKnowledgeConfig().activeAcademicYear;
const cases=[
  {query:'Explain PET examination pattern.',intent:'pet',source:'svpcet-pet-exam-pattern',terms:[/question/i,/mark/i]},
  {query:'PET exam ka pattern kya hai',intent:'pet',source:'svpcet-pet-exam-pattern',terms:[/question/i,/mark/i]},
  {query:'Explain Pre-PhD coursework.',intent:'phd',source:'svpcet-pre-phd-coursework-guidelines',terms:[/course\s?work/i,/credit/i]},
  {query:'What are the progress seminar requirements?',intent:'phd',source:'svpcet-phd-progress-seminar-guidelines',terms:[/10\s+slides/i,/presentation/i]},
  {query:'Explain the Ph.D. admission procedure.',intent:'phd',source:'svpcet-phd-direction-7-2026',terms:[/admission/i]},
  {query:'What hostel facilities are available?',intent:'hostel',source:'svpcet-hostels',terms:[/mess|furnished|wi.?fi|security/i]},
  {query:'Explain the scholarship procedure.',intent:'scholarship',source:'svpcet-faq',terms:[/scholarship/i,/government|govt|apply|portal|norms/i]},
  {query:'What are the research-centre regulations?',intent:'phd',source:'svpcet-phd-direction-7-2026',terms:[/research/i]},
  {query:'mech phd progress seminar presentation kya hai',intent:'phd',source:'svpcet-phd-progress-seminar-guidelines',
    entities:{program:'phd',branch:'mechanical_engineering'},terms:[/10\s+slides/i]}
];
const results=[];
for(const item of cases){
  const result=await retrieveEvidence(database,{query:item.query,intent:item.intent,academicYear:year,normalizedEntities:item.entities});
  const evidence=result.evidence.filter(e=>e.sourceId===item.source);
  const passed=evidence.some(e=>item.terms.every(term=>term.test(e.text)))
    && result.evidence.length<=5 && result.candidatesConsidered<=30
    && result.evidence.every(e=>e.classification!=='historical'&&e.provenance.length>0&&e.sourceTextUntrusted);
  results.push({query:item.query,expectedSource:item.source,passed,status:result.status,
    candidatesConsidered:result.candidatesConsidered,timings:result.timings,
    evidence:result.evidence.map(e=>({sourceId:e.sourceId,chunkId:e.chunkId,page:e.page,heading:e.heading,
      text:e.text,scores:e.scores,provenanceCount:e.provenance.length,conflicts:e.conflicts}))});
  console.error(`[retrieval] ${passed?'PASS':'FAIL'} ${item.query}`);
}
const negative=[];
async function check(name,options,predicate){
  const result=await retrieveEvidence(database,{academicYear:year,...options});
  const passed=predicate(result);
  negative.push({name,passed,status:result.status,sources:result.evidence.map(e=>e.sourceId),timings:result.timings});
  console.error(`[retrieval] ${passed?'PASS':'FAIL'} ${name}`);
}
await check('unrelated query fails closed',{query:'bitcoin cryptocurrency mining wallet'},r=>r.status==='not_found');
await check('restricted candidate query excluded',{query:'PET result candidate names list'},r=>r.status==='restricted');
await check('historical source excluded for current year',{
  query:'admission process',intent:'admission_process',filters:{sourceIds:['svpcet-admission-process-2019-20']}
},r=>r.status==='not_found');
await check('explicit historical year retrieves historical evidence',{
  query:'admission process',intent:'admission_process',academicYear:'2019-20',filters:{sourceIds:['svpcet-admission-process-2019-20']}
},r=>r.evidence.length>0&&r.evidence.every(e=>e.academicYear==='2019-20'&&e.classification==='historical'));
await check('supervisor vacancy conflict is not silently resolved',{
  query:'PhD supervisor vacancy seats',intent:'phd',filters:{sourceIds:['svpcet-phd-vacancy-status']}
},r=>r.status==='conflict'&&r.evidence.some(e=>e.conflicts.some(c=>c.topic==='phd_vacancy')));
await check('PET pattern has no unrelated vacancy/date conflict',{
  query:'Explain PET exam pattern',intent:'pet',filters:{sourceIds:['svpcet-pet-exam-pattern']}
},r=>r.status==='ok'&&r.evidence.length>0&&r.evidence.every(e=>!e.conflicts.length));
await check('mechanical filter excludes branch-specific CSE evidence',{
  query:'progress seminar requirements',intent:'phd',normalizedEntities:{program:'phd',branch:'mechanical_engineering'}
},r=>r.evidence.length>0&&r.evidence.every(e=>!e.branches.length||e.branches.includes('mechanical_engineering')));
await check('provider failure keeps explicit lexical-only evidence',{
  query:'PET exam pattern',intent:'pet',apiKey:''
},r=>r.evidence.length>0&&r.degraded&&r.warnings.some(w=>w.code==='SEMANTIC_RETRIEVAL_UNAVAILABLE'));
await check('field-specific sanctioned intake authority prefers AICTE',{
  query:'Computer science engineering sanctioned intake',intent:'intake',
  normalizedEntities:{program:'btech',branch:'computer_science_engineering',admissionRoute:'first_year'},
  filters:{field:'sanctioned_intake'}
},r=>r.evidence[0]?.sourceId==='svpcet-aicte-eoa-report-2026-27'&&r.evidence[0]?.trace.authorityPriority===10);
const report={ok:[...results,...negative].every(r=>r.passed),academicYear:year,
  passed:[...results,...negative].filter(r=>r.passed).length,total:results.length+negative.length,results,negative};
const reportArg=process.argv.find(a=>a.startsWith('--report='));
if(reportArg)await fs.writeFile(path.resolve(reportArg.slice(9)),JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));
if(!report.ok)process.exitCode=1;
