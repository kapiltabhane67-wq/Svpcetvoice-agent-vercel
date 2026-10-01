import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalFromFacts,formatFact} from '../../server/knowledge/service/canonical.js';
import {criticalValues,validateGroundedTranscript} from '../../client/src/voice/evidenceGate.js';

const base={academic_year:'2026-27',programme_name:'B.Tech'};
const fee=(id,field,amount)=>({...base,fact_id:id,field_key:field,fact_type:'fee_component',typed_value:{component_code:field,amount,currency_code:'INR'}});
function result(facts,intent='fee',question='fee',context={program:'btech'}) {
  const generated=canonicalFromFacts(facts,{intent,question},context,'ok');
  return {status:'ok',canonicalAnswer:generated.text,answerGeneration:generated,
    facts:facts.map(f=>({assertionId:f.fact_id,type:f.fact_type,value:f.typed_value}))};
}
test('fee speech checks only contributing assertions, never unrelated components',()=>{
  const r=result([fee('full','full_fee',20739),fee('deposit','caution_money',10000),fee('other','total_amount_omb',31939)]);
  assert.deepEqual(r.answerGeneration.generatedFromAssertionIds,['full']);
  assert.deepEqual(criticalValues(r),['full fee: ₹20,739']);
  assert.equal(validateGroundedTranscript(r,r.canonicalAnswer).ok,true);
  for(const text of [r.canonicalAnswer.replace('20,739','21,000'),r.canonicalAnswer+' Guaranteed admission.',r.canonicalAnswer.replace('20,739','120,739')])
    assert.equal(validateGroundedTranscript(r,text).ok,false);
});
test('formatter and validation change together when fee values change',()=>{
  const r=result([fee('full','full_fee',159000)]);
  assert.match(r.canonicalAnswer,/1,59,000/);assert.match(criticalValues(r)[0],/1,59,000/);
  assert.equal(validateGroundedTranscript(r,r.canonicalAnswer).ok,true);
});
test('every actually spoken assertion must be present and validated',()=>{
  const r=result([fee('a','tuition_fee',100),fee('b','development_fee',20)],'fee','total');
  assert.equal(criticalValues(r).length,2);
  assert.equal(validateGroundedTranscript(r,r.canonicalAnswer.replace('development fee: ₹20','')).ok,false);
  for(const mutate of [x=>delete x.answerGeneration,x=>x.answerGeneration.generatedFromAssertionIds.push('missing'),
    x=>x.answerGeneration.validationExpectations.pop(),x=>x.answerGeneration.validationExpectations[0].assertionId='other',
    x=>x.facts.splice(0,1)]){
    const broken=structuredClone(r);mutate(broken);assert.equal(validateGroundedTranscript(broken,r.canonicalAnswer).reason,'invalid_validation_provenance');
  }
});
test('dates use the exact canonical timezone formatter, not raw ISO timestamps',()=>{
  for(const zone of ['Asia/Kolkata','UTC','America/New_York']){
    const f={...base,fact_id:'date',fact_type:'admission_date',typed_value:{event_name:'deadline',
      ends_at:'2026-09-15T11:30:00+00:00',timezone_name:zone}};
    const r=result([f],'deadline','deadline');
    assert.deepEqual(criticalValues(r),[formatFact(f)]);
    assert.equal(validateGroundedTranscript(r,r.canonicalAnswer).ok,true);
    assert.equal(r.canonicalAnswer.includes(f.typed_value.ends_at),false);
    if(zone==='Asia/Kolkata')assert.match(r.canonicalAnswer,/15 September 2026 at 5:00 pm/);
    if(zone==='UTC')assert.match(r.canonicalAnswer,/11:30 am/);
    if(zone==='America/New_York')assert.match(r.canonicalAnswer,/7:30 am/);
  }
});
test('timezone day rollover and wrong timezone speech fail safely',()=>{
  const f={...base,fact_id:'date',fact_type:'admission_date',typed_value:{event_name:'deadline',ends_at:'2026-09-15T23:30:00Z',timezone_name:'Asia/Kolkata'}};
  const r=result([f],'deadline','deadline');assert.match(r.canonicalAnswer,/16 September 2026 at 5:00 am/);
  assert.equal(validateGroundedTranscript(r,r.canonicalAnswer.replace('16 September','15 September')).ok,false);
  assert.equal(validateGroundedTranscript(r,r.canonicalAnswer.replace('Asia/Kolkata','UTC')).ok,false);
});
test('formatted expectations preserve percentage and leading-zero code exactly',()=>{
  for(const f of [
    {...base,fact_id:'code',fact_type:'programme_code',typed_value:{code_type:'dte_programme',code_value:'0417424210'}},
    {...base,fact_id:'percentage',fact_type:'eligibility_rule',typed_value:{criterion_code:'minimum',comparison_operator:'gte',percentage_value:45}}
  ]){
    const r=result([f],'eligibility','eligibility');assert.equal(validateGroundedTranscript(r,r.canonicalAnswer).ok,true);
    assert.equal(validateGroundedTranscript(r,r.canonicalAnswer.replace('0417424210','417424210').replace('45%','40%')).ok,false);
  }
});
