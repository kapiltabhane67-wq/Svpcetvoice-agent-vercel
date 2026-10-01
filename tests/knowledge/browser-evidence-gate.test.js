import test from 'node:test';
import assert from 'node:assert/strict';
import {createEvidenceGate,requiresSvpcetKnowledge,validateGroundedTranscript,approvedPocSpeech} from '../../client/src/voice/evidenceGate.js';

function fixture(result){return {...result,facts:result.facts.map((f,i)=>({...f,assertionId:`fixture-${i}`})),
  answerGeneration:{generatedFromAssertionIds:['fixture-0'],validationExpectations:[{assertionId:'fixture-0',formattedText:result.canonicalAnswer}]}};}
const fee=fixture({status:'ok',canonicalAnswer:'The exact published fee is ₹20,739.',facts:[{type:'fee_component',value:{amount:20739,currency_code:'INR'}}]});
test('factual audio cannot be released without verified retrieval',()=>{
  const released=[],discarded=[];const gate=createEvidenceGate({onRelease:x=>released.push(x),onDiscard:x=>discarded.push(x)});
  gate.beginUserTurn();gate.input('What is CSE first year eligibility?');gate.audio('unverified');gate.output('It is 45 percent.');
  const result=gate.complete();assert.equal(result.released,false);assert.deepEqual(released,[]);assert.equal(discarded[0].reason,'mandatory_retrieval_missing');
});
test('audio received before tool completion is discarded and only grounded audio is releasable',()=>{
  const released=[];const gate=createEvidenceGate({onRelease:x=>released.push(x)});gate.beginUserTurn();gate.input('BTech OBC girls fee');
  gate.audio('model-memory-audio');const token=gate.knowledgeStarted();gate.audio('pending-tool-audio');gate.knowledgeResolved(fee,token);gate.audio('grounded-audio');gate.output('The exact published fee is ₹20,739.');
  assert.equal(gate.complete().released,true);assert.deepEqual(released,['grounded-audio']);
});
test('critical numbers and leading-zero codes must survive output transcription',()=>{
  assert.equal(validateGroundedTranscript(fee,'It is around ₹21,000.').ok,false);
  const code=fixture({status:'ok',canonicalAnswer:'The code is 0417424210.',facts:[{type:'programme_code',value:{code_value:'0417424210'}}]});
  assert.equal(validateGroundedTranscript(code,'The code is 0417424210.').ok,true);
  assert.equal(validateGroundedTranscript(code,'The code is 417424210.').ok,false);
});
test('all non-ok statuses require their safe spoken semantics',()=>{
  const examples={needs_clarification:'Which programme are you asking about?',not_found:"I don't have a verified record for that.",
    historical_only:'This is historical information for 2025-26.',low_confidence:'I cannot confirm that from the limited evidence.',
    conflict:'The official sources conflict, so I cannot choose a value.',service_unavailable:'The service is temporarily unavailable. Please try again.',
    restricted:'I cannot share restricted applicant records.'};
  for(const [status,text]of Object.entries(examples)) {
    const result=status==='historical_only'?fixture({status,facts:[{type:'reference'}],canonicalAnswer:text}):{status,facts:[],clarification:status==='needs_clarification'?text:null};
    assert.equal(validateGroundedTranscript(result,approvedPocSpeech(result)).ok,true,status);
  }
});
test('correct number plus unsupported speech is rejected',()=>{
  assert.equal(validateGroundedTranscript(fee,`${fee.canonicalAnswer} Please consult a healthcare professional.`).ok,false);
  const intake=fixture({status:'ok',canonicalAnswer:'Intake is 60.',facts:[{type:'sanctioned_intake',value:{sanctioned_intake:60}}]});
  assert.equal(validateGroundedTranscript(intake,'Intake is 160.').ok,false);
  assert.equal(validateGroundedTranscript(intake,'Intake is 60. Guaranteed admission.').ok,false);
  assert.equal(validateGroundedTranscript(intake,'Intake is 60.').ok,true);
});
test('narrative without approved speech is not falsely certified by the POC',()=>{
  assert.equal(validateGroundedTranscript({status:'ok',facts:[]},'Any invented answer.').reason,'approved_speech_unavailable');
});
test('only narrow conversational acknowledgements bypass retrieval',()=>{
  for(const q of ['hello','thank you','goodbye','okay','yes'])assert.equal(requiresSvpcetKnowledge(q),false,q);
  for(const q of ['first year','OBC girls','CSE','hostel','unknown SVPCET detail'])assert.equal(requiresSvpcetKnowledge(q),true,q);
});
test('late tool results cannot unlock another turn or an interrupted turn',()=>{
  const gate=createEvidenceGate();gate.beginUserTurn();gate.input('fee');const old=gate.knowledgeStarted();
  gate.interrupt();gate.input('intake');assert.equal(gate.knowledgeResolved(fee,old),false);
  gate.audio('stale');gate.output(fee.canonicalAnswer);assert.equal(gate.complete().released,false);
  gate.beginUserTurn();gate.input('fee');const first=gate.knowledgeStarted(),second=gate.knowledgeStarted();
  assert.equal(gate.knowledgeResolved(fee,first),false);assert.equal(gate.knowledgeResolved(fee,second),true);
});
test('greeting bypass does not authorize factual output or an implicit opening',()=>{
  const gate=createEvidenceGate();gate.audio('unverified');gate.output('Intake is 60.');assert.equal(gate.complete().released,false);
  gate.beginUserTurn();gate.input('hello');gate.audio('unverified');gate.output('Hello. Intake is 60.');assert.equal(gate.complete().released,false);
  gate.beginUserTurn();gate.input('hello');gate.audio('greeting');gate.output('Hello!');assert.equal(gate.complete().released,true);
});
test('oversized audio buffers fail closed',()=>{
  const gate=createEvidenceGate({maxAudioCharacters:3});gate.beginUserTurn();gate.input('hello');gate.output('hello');gate.audio('1234');
  assert.equal(gate.complete().reason,'audio_buffer_limit');
});
