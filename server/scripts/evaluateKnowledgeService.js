import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import dotenv from 'dotenv';
import {queryKnowledge,createKnowledgeService} from '../knowledge/service/queryKnowledge.js';
dotenv.config({path:path.join(path.dirname(fileURLToPath(import.meta.url)),'..','.env'),quiet:true});

const cases=[
  {q:'What is B.Tech eligibility?',status:'needs_clarification',missing:'admissionRoute'},
  {q:'CSE eligibility?',status:'needs_clarification',missing:'admissionRoute'},
  {q:'CSE first year eligibility?',status:'ok',field:'minimum_percentage_open',value:['percentage_value',45],source:'svpcet-admissions-hub'},
  {q:'Direct second year Mechanical eligibility?',status:'ok',field:'minimum_percentage_diploma_open',value:['percentage_value',45]},
  {q:'BTech OBC girls fee?',status:'needs_clarification',missing:'admissionRoute'},
  {q:'Open category BTech fee?',status:'needs_clarification',missing:'admissionRoute'},
  {q:'BTech first year OBC girls fee?',status:'ok',field:'full_fee',value:['amount',20739]},
  {q:'BTech first year Open fee?',status:'ok',field:'full_fee',value:['amount',159000],source:'svpcet-fra-fee-structure-2026-27'},
  {q:'What is ENTC intake?',status:'ok',value:['sanctioned_intake',60],source:'svpcet-aicte-eoa-report-2026-27'},
  {q:'How many seats are there in IT?',status:'ok',value:['sanctioned_intake',60],branch:'btech_information_technology'},
  {q:'MCA eligibility?',status:'ok',field:'minimum_percentage_open',value:['percentage_value',50]},
  {q:'MBA entrance exam?',status:'ok',value:['exam_id','mah_mba_mms_cet']},
  {q:'BBA documents?',status:'conflict',conflict:'conflict-bba-entrance-wording'},
  {q:'What is the admission deadline?',status:'needs_clarification',missing:'program'},
  {q:'What is the BTech admission deadline?',status:'ok',field:'all_admission_cutoff',source:'svpcet-admission-activity-schedule-2026-08-21'},
  {q:'Explain PET pattern.',status:'ok',route:'rag',source:'svpcet-pet-exam-pattern',text:/question|methodology/i},
  {q:'Explain Ph.D. coursework.',status:'ok',route:'rag',source:'svpcet-phd-direction-7-2026',text:/12 credits/i},
  {q:'Explain Pre-PhD coursework.',status:'ok',route:'rag',source:'svpcet-pre-phd-coursework-guidelines',text:/credit|coursework|course work/i},
  {q:'Explain progress seminar rules.',status:'ok',route:'rag',source:'svpcet-phd-progress-seminar-guidelines',text:/10\s+slides/i},
  {q:'What hostel facilities are available?',status:'ok',route:'rag',source:'svpcet-hostels',text:/mess|wi.?fi|security/i},
  {q:'Explain the scholarship procedure.',status:'ok',route:'rag',source:'svpcet-faq',text:/scholarship/i},
  {q:'Explain Ph.D. admission procedure.',status:'ok',route:'rag',source:'svpcet-phd-direction-7-2026',text:/admission/i},
  {q:'Explain PET pattern and tell me the exact number of questions.',status:'ok',route:'hybrid',value:['total_questions',100],source:'svpcet-pet-exam-pattern'},
  {q:'B tech ka eligibility kya hai',status:'needs_clarification',missing:'admissionRoute'},
  {q:'CS ka fee',status:'needs_clarification',missing:'admissionRoute'},
  {q:'mech admission',status:'needs_clarification',missing:'admissionRoute'},
  {q:'ENTC fees',status:'needs_clarification',missing:'admissionRoute'},
  {q:'direct second year ka eligibility',status:'ok',field:'diploma_qualification'},
  {q:'E and TC intake',status:'ok',branch:'btech_electronics_telecommunication'},
  {q:'DSY TFWS fee',status:'conflict',conflict:'conflict-dsy-tfws-fee',text:/19735/},
  {q:'BBA DTE code',status:'conflict',conflict:'conflict-bba-bca-code',text:/0417410110/},
  {q:'BCA DTE code',status:'conflict',conflict:'conflict-bba-bca-code',text:/0417410110/},
  {q:'PhD supervisor vacancies',status:'conflict',conflict:'conflict-phd-vacancy-detail'},
  {q:'BTech admission process in 2019-20',status:'historical_only',context:{program:'btech',admissionRoute:'first_year'},source:'svpcet-admission-process-2019-20'},
  {q:'BTech first year open fee 2027-28',status:'historical_only',value:['amount',159000]},
  {q:'Bitcoin cryptocurrency wallet',status:'not_found'},
  {q:'MCA fully dimensioned cutoff',status:'not_found'},
  {q:'PET negative marking exact rule',status:'not_found'},
  {q:'How many credits for PhD coursework?',status:'not_found',route:'structured'},
  {q:'DSY Mechanical intake',status:'not_found',route:'structured'},
  {q:'Give PET result candidate names list',status:'restricted'},
  {q:'BTech first year OBC Maharashtra domicile eligibility',status:'low_confidence'},
  {q:'CSE first year DTE code',status:'ok',value:['code_value','0417424210']},
  {q:'BCA first year eligibility',status:'ok',field:'qualifying_examination'},
  {q:'MTech automotive eligibility',status:'ok',value:['percentage_value',50]},
  {q:'BCA open fee',status:'ok',value:['amount',45000]},
  {q:'MBA open fee',status:'ok',value:['amount',100000]},
  {q:'MCA open fee',status:'ok',value:['amount',90000]}
];
for(const branch of ['Mechanical','Electrical','Civil','Data Science','CSBS','Cyber Security','Industrial IoT','Robotics AI','Big Data Analytics','Automotive','Power electronics','VLSI','Structural','AI ML'])
  cases.push({q:`${branch} intake`,status:'ok',source:'svpcet-aicte-eoa-report-2026-27'});
const results=[];
for(const item of cases) {
  const r=await queryKnowledge({question:item.q,conversationContext:item.context||{}});
  const checks={status:r.status===item.status};
  if(item.missing)checks.missing=r.missing.includes(item.missing);
  if(item.route)checks.route=r.route===item.route;
  if(item.field)checks.field=r.facts.some(f=>f.field===item.field);
  if(item.branch)checks.branch=r.facts.some(f=>f.branch===item.branch);
  if(item.source)checks.source=r.evidence.some(e=>e.sourceId===item.source);
  if(item.value)checks.value=r.facts.some(f=>(!item.field||f.field===item.field)&&String(f.value[item.value[0]])===String(item.value[1]));
  if(item.conflict)checks.conflict=r.conflicts.some(c=>c.conflictId===item.conflict);
  if(item.text)checks.text=r.evidence.some(e=>item.text.test(e.text||''));
  checks.noRestricted=r.evidence.every(e=>!e.sourceId||!['svpcet-pet-2026-results','svpcet-phd-eligible-candidate-list-2026','svpcet-phd-merit-list-2026-27'].includes(e.sourceId));
  checks.generatedFromFacts=!r.canonicalAnswer||!r.answerGeneration||r.answerGeneration.generatedFromAssertionIds.every(id=>r.facts.some(f=>f.assertionId===id));
  const passed=Object.values(checks).every(Boolean);
  results.push({question:item.q,expectedStatus:item.status,passed,checks,response:r});
  console.error(`[stage8] ${passed?'PASS':'FAIL'} ${item.q}: ${r.status}`);
}
let context={};const turns=[];
for(const question of ['B.Tech fee','First year','OBC girls']) {
  const r=await queryKnowledge({question,conversationContext:context});context=r.updatedContext;turns.push(r);
}
const sequential=turns[0].status==='needs_clarification'&&turns[1].missing.includes('category')&&turns[2].status==='ok'
  &&turns[2].facts.some(f=>f.field==='full_fee'&&Number(f.value.amount)===20739);
results.push({question:'multi-turn fee sequence',passed:sequential,responses:turns});
const brokenRag=createKnowledgeService({retriever:async()=>({status:'service_unavailable',evidence:[]})});
const isolated=await brokenRag({question:'BTech first year open fee'});
const failed=await brokenRag({question:'Explain PET pattern'});
results.push({question:'real typed database with RAG dependency down',passed:isolated.status==='ok'&&failed.status==='service_unavailable',structured:isolated.status,narrative:failed.status});
const report={stage:8,createdAt:new Date().toISOString(),ok:results.every(r=>r.passed),passed:results.filter(r=>r.passed).length,total:results.length,results};
const output=process.argv.find(a=>a.startsWith('--report='));
if(output)await fs.writeFile(path.resolve(output.slice(9)),JSON.stringify(report,null,2));
console.log(JSON.stringify({ok:report.ok,passed:report.passed,total:report.total},null,2));
if(!report.ok)process.exitCode=1;
