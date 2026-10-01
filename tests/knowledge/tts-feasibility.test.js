import test from 'node:test';
import assert from 'node:assert/strict';
import {ttsBody,transcriptionBody,transcriptionText,releaseDecision,TRANSCRIBE_MODEL} from '../../server/scripts/ttsFeasibilitySupport.js';
const knowledge={status:'ok',canonicalAnswer:'The code is 0417424210.',facts:[{assertionId:'code'}],answerGeneration:{generatedFromAssertionIds:['code'],validationExpectations:[{assertionId:'code',formattedText:'The code is 0417424210.'}]}};
const completed={ttsComplete:true,transcriptionComplete:true,audioBytes:100};
test('TTS POC sends canonical speech only and blind verbatim ASR has no expected-text hints',()=>{
  assert.ok(ttsBody(knowledge.canonicalAnswer).contents[0].parts[0].text.endsWith(knowledge.canonicalAnswer));
  const body=transcriptionBody(Buffer.from('wav'));
  assert.equal(body.model,TRANSCRIBE_MODEL);assert.equal(body.stream,false);assert.equal(body.store,false);
  assert.deepEqual(body.generation_config,{transcription_config:{mode:{type:'verbatim'}}});
  assert.equal(body.input.length,1);assert.equal(body.input[0].type,'audio');
  assert.equal(JSON.stringify(body).includes(knowledge.canonicalAnswer),false);
});
test('TTS POC rejects missing/extra speech, changed codes and incomplete stages',()=>{
  assert.equal(releaseDecision(knowledge,knowledge.canonicalAnswer,completed).ok,true);
  for(const text of ['', 'The code is 417424210.', knowledge.canonicalAnswer+' Guaranteed admission.'])assert.equal(releaseDecision(knowledge,text,completed).ok,false);
  for(const patch of [{ttsComplete:false},{transcriptionComplete:false},{audioBytes:0}])assert.equal(releaseDecision(knowledge,knowledge.canonicalAnswer,{...completed,...patch}).ok,false);
});
test('transcription parser ignores input/thought content and fails closed on incomplete or inconsistent responses',()=>{
  assert.equal(transcriptionText({status:'completed',steps:[{type:'user_input',content:[{type:'text',text:'not output'}]},{type:'model_output',content:[{type:'thought',text:'not output'},{type:'text',text:'actual'}]}]}),'actual');
  assert.equal(transcriptionText({status:'in_progress',output_text:'partial'}),'');
  assert.throws(()=>transcriptionText({status:'completed',output_text:'one',steps:[{type:'model_output',content:[{type:'text',text:'two'}]}]}));
});
