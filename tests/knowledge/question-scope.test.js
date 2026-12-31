import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeKnowledgeQuery } from '../../server/knowledge/normalization/normalizeQuery.js';
import { planKnowledgeRoute } from '../../server/knowledge/service/policy.js';
import { scopeForQuestion } from '../../server/knowledge/service/scope.js';
import { createKnowledgeService } from '../../server/knowledge/service/queryKnowledge.js';
import { composeNarrative } from '../../server/knowledge/service/narrative.js';
import { knowledgeForConversation } from '../../client/src/voice/browserKnowledge.js';

const memory={program:'btech',branch:'computer_science_engineering',admissionRoute:'direct_second_year',category:'obc',gender:'female',academicYear:'2026-27',lastIntent:'admission_process'};
function plan(question,context=memory) {
  const n=normalizeKnowledgeQuery({text:question,context,activeAcademicYear:'2026-27'});
  const p=planKnowledgeRoute(question,n);
  return {n,p,s:scopeForQuestion(p,n)};
}
for(const [question,intent] of [
  ['Which courses are available for B.Tech Direct Second Year admission?','programme'],
  ['courses bata specific','programme'],['Which branches for admission?','branch'],
  ['What are the admission eligibility criteria for these courses?','eligibility'],
  ['What are the fees for these courses?','fee'],['Which documents for admission?','documents'],
  ['How to apply for these courses?','admission_process'],['What courses have available seats?','intake'],
  ['What is the course duration?','duration'],['What is the college placement support?','placements'],
  ['What is the bus fee?','transport'],['What is the highest placement package?','placements']
]) test(`question routes independently: ${question}`,()=>assert.equal(plan(question).p.intent,intent));

test('catalogue ignores stale branch/route/category without erasing conversation memory',()=>{
  const {s,n}=plan('courses bata specific');
  assert.equal(s.kind,'course_catalogue');assert.equal(s.context.program,'btech');assert.equal(s.context.branch,null);
  assert.equal(s.context.admissionRoute,undefined);assert.equal(s.context.category,undefined);
  assert.equal(n.updatedContext.admissionRoute,'direct_second_year');assert.equal(n.updatedContext.branch,memory.branch);
  assert.equal(plan('Tell me about the CSE course').s.context.branch,memory.branch);
  assert.equal(plan('List all college courses').s.context.program,null);
  assert.equal(plan('List all B.Tech branches, not only CSE').s.context.branch,null);
});

test('B.Voc admission status uses RAG and does not ask which programme',()=>{
  for(const question of [
    'Is B.Voc still accepting new admissions?',
    'What is the status of B.Voc admissions after 2025?',
    'Was 2025 the last B.Voc intake?'
  ]) {
    const {n,p}=plan(question,{});
    assert.equal(n.updatedContext.program,'bvoc',question);
    assert.equal(p.route,'rag',question);
    assert.deepEqual(p.missing,[],question);
  }
});

test('B.Voc document questions stay document questions and route only to B.Voc evidence',()=>{
  const {n,p}=plan('What documents are required for B.Voc admission?',{});
  assert.equal(n.updatedContext.program,'bvoc');
  assert.equal(p.intent,'documents');
  assert.equal(p.route,'rag');
  assert.equal(p.bvocDocumentQuery,true);
  assert.deepEqual(p.missing,[]);
});
for(const q of ['What is the fee?','What documents are needed?','What is eligibility?','What is the sanctioned intake?','What is course duration?','What is the deadline?','What is the cutoff?'])test(`applicability is NOT broadened for ${q}`,()=>{
  const {s}=plan(q);assert.equal(s.context.admissionRoute,'direct_second_year');assert.equal(s.context.category,'obc');
});
for(const q of ['What are the hostel facilities?','What is the admission office contact?','What placement support is available?','Tell me about transport','What campus facilities exist?'])test(`college-wide question ignores personal admission filters: ${q}`,()=>{
  const {s}=plan(q);assert.equal(s.context.admissionRoute,undefined);assert.equal(s.context.category,undefined);
});
test('unknown bus fees and salary figures never select tuition or a general narrative',()=>{
  for(const q of ['What are the bus fees?','What is the highest placement package?']){
    const {p}=plan(q,{});assert.equal(p.route,'structured');assert.deepEqual(p.types,[]);assert.deepEqual(p.missing,[]);
  }
});
test('entrance test is not automatically a PhD PET question',()=>assert.notEqual(plan('Which entrance test for B.Tech admission?').p.intent,'pet'));

test('service passes catalogue scope to repository and selection, but returns DSY memory',async()=>{
  let seen;
  const row={fact_id:'course1',fact_type:'sanctioned_intake',field_key:'sanctioned_intake',programme_id:'btech',programme_name:'Bachelor of Technology',branch_id:'btech_computer_science_engineering',branch_name:'Computer Science and Engineering',route_id:'first_year',academic_year:'2026-27',gender_scope:'all',domicile_scope:'all',minority_scope:'all',record_status:'current',typed_value:{sanctioned_intake:120},evidence:[{evidenceId:'e1',accessClass:'public',text:'Approved intake row',authority:[{priority:1,outcome:'supports'}]}]};
  const service=createKnowledgeService({repository:{snapshot:async()=>({generation:'g',academicYear:'2026-27'}),conflicts:async()=>[],facts:async(p,c)=>{seen=c;return [row];}}});
  const result=await service({question:'courses bata specific',conversationContext:memory});
  assert.equal(result.status,'ok');assert.equal(seen.admissionRoute,undefined);assert.equal(result.updatedContext.admissionRoute,'direct_second_year');
  assert.match(result.canonicalAnswer,/Computer Science/);assert.match(result.canonicalAnswer,/separate confirmation/);
  assert.doesNotMatch(result.canonicalAnswer,/120|\(BTECH, direct second year\)/);
  const voice=knowledgeForConversation(result);assert.equal(voice.facts[0].value,undefined);assert.equal(voice.facts[0].admissionRoute,undefined);
  assert.equal(voice.answerScope.kind,'course_catalogue');
});
const chunk=(text,patch={})=>({text,chunkId:'c1',sourceId:'s1',sourceVersionId:'v1',sourceTitle:'Prospectus',sourceUrl:'https://example.org/official.pdf',academicYear:'2026-27',classification:'current',accessClass:'public',sourceTextUntrusted:true,...patch});
test('degree fragments cannot become admission process answers; next usable source can answer',()=>{
  const query={question:'Explain B.Tech Direct Second Year admission',intent:'admission_process',status:'ok',academicYear:'2026-27'};
  const fragments=chunk('(Information Technology) B.E.');
  assert.equal(composeNarrative({...query,evidence:[fragments]}).status,'low_confidence');
  assert.equal(composeNarrative({...query,evidence:[chunk('Final decision will be taken by College Management & Admission In charge.')]}).status,'low_confidence');
  const relevant=chunk('Direct Second Year admission applicants must submit the application through CAP.',{chunkId:'c2',sourceId:'s2',sourceVersionId:'v2',sourceTitle:'Admission procedure'});
  const result=composeNarrative({...query,evidence:[fragments,relevant]});
  assert.equal(result.status,'ok');assert.equal(result.narrative.segments[0].sourceVersionId,'v2');
});
test('hostel keyword cannot validate an unrelated pool-depth answer',()=>{
  const result=composeNarrative({question:'What is the depth of the hostel swimming pool?',intent:'hostel',status:'ok',academicYear:'2026-27',evidence:[chunk('Separate mess facilities\nSingle occupancy rooms\n24 hours security\nWi-Fi hostel campus',{sourceTitle:'Hostels'})]});
  assert.equal(result.status,'low_confidence');
});
