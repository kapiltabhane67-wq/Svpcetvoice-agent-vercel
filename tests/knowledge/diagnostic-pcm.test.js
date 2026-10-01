import test from 'node:test';
import assert from 'node:assert/strict';
import {pcmWav,transcribeDiagnosticWav} from '../../server/scripts/diagnosticPcm.js';

test('diagnostic WAV wraps PCM without changing samples',()=>{
  const pcm=Buffer.from([1,0,255,127,0,128]),wav=pcmWav(pcm);
  assert.equal(wav.toString('ascii',0,4),'RIFF');assert.equal(wav.readUInt32LE(24),24000);
  assert.equal(wav.readUInt16LE(22),1);assert.equal(wav.readUInt16LE(34),16);
  assert.equal(wav.readUInt32LE(40),pcm.length);assert.deepEqual(wav.subarray(44),pcm);
  assert.throws(()=>pcmWav(Buffer.from([1])));assert.throws(()=>pcmWav(Buffer.alloc(0)));
});
test('independent ASR receives audio only, no expected answer, Live transcript, database or production prompt',async()=>{
  const wav=pcmWav(Buffer.from([0,0]));let seen;
  const result=await transcribeDiagnosticWav(wav,{env:{GEMINI_API_KEY:'test-secret',GEMINI_TEXT_MODEL:'configured-model'},
    request:async(url,options)=>{seen={url,options,body:JSON.parse(options.body)};return {ok:true,json:async()=>({candidates:[{content:{parts:[{text:'Sixty.'}]}}]})};}});
  assert.equal(result.transcript,'Sixty.');assert.equal(result.expectedAnswerSupplied,false);
  assert.equal(seen.url.includes('test-secret'),false);assert.equal(seen.body.contents.length,1);
  assert.equal(seen.body.contents[0].parts.length,2);assert.deepEqual(Buffer.from(seen.body.contents[0].parts[1].inlineData.data,'base64'),wav);
  assert.equal(seen.body.systemInstruction,undefined);assert.equal(seen.body.tools,undefined);
  assert.equal(JSON.stringify(result).includes('test-secret'),false);
});
test('diagnostic ASR failure does not leak provider errors/secrets or return guessed speech',async()=>{
  const result=await transcribeDiagnosticWav(pcmWav(Buffer.from([0,0])),{env:{GEMINI_API_KEY:'secret'},
    request:async()=>({ok:false,status:503,json:async()=>({error:{message:'secret raw endpoint'}})})});
  assert.equal(result.status,'unavailable');assert.equal(result.transcript,undefined);
  assert.equal(JSON.stringify(result).includes('secret'),false);
});
