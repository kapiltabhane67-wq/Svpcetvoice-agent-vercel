import fs from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import dotenv from 'dotenv';
import {pcmWav} from './diagnosticPcm.js';
import {ttsBody,transcriptionBody,transcriptionText,releaseDecision,TTS_MODEL,TRANSCRIBE_MODEL} from './ttsFeasibilitySupport.js';
import {validateGroundedTranscript} from '../../client/src/voice/evidenceGate.js';
dotenv.config({path:new URL('../.env',import.meta.url),quiet:true});
const {queryKnowledge}=await import('../knowledge/service/queryKnowledge.js');
const sha=b=>createHash('sha256').update(b).digest('hex');
const destination='docs/stage-9-tts-feasibility.json';
try{await fs.access(destination);throw new Error('Report already exists; refuse overwrite');}catch(e){if(e.code!=='ENOENT')throw e;}
const report={stage:9,models:{tts:TTS_MODEL,transcription:TRANSCRIBE_MODEL},verbatim:true,
  productionIntegration:false,liveUsed:false,releaseSink:'diagnostic WAV only',createdAt:new Date().toISOString(),cases:[]};
async function request(endpoint,body){
  const start=performance.now();
  try{
    const r=await fetch('https://generativelanguage.googleapis.com/v1beta/'+endpoint,{method:'POST',
      headers:{'Content-Type':'application/json','x-goog-api-key':process.env.GEMINI_API_KEY},
      body:JSON.stringify(body),signal:AbortSignal.timeout(60000)});
    const result=await r.json();
    return {ok:r.ok,httpStatus:r.status,result:r.ok?result:undefined,errorStatus:r.ok?undefined:result.error?.status,
      latencyMs:performance.now()-start};
  }catch{return {ok:false,reason:'REQUEST_TIMEOUT_OR_TRANSPORT_FAILURE',latencyMs:performance.now()-start};}
}
const questions=['E and TC intake','BTech first year OBC girls fee','CSE first year eligibility','CSE first year DTE code','What is the BTech admission deadline?',
  'IT intake','BTech first year Open fee','CSE first year eligibility','CSE first year DTE code','What is the BTech admission deadline?'];
let dependencyFailures=0;
for(const [index,question]of questions.entries()){
  const start=performance.now(),row={id:'T'+String(index+1).padStart(2,'0'),requestId:randomUUID(),question,releasedBytes:0,passed:false,latency:{}};
  let dependencyFailed=false,stop=false;
  try{
    const kstart=performance.now(),knowledge=await queryKnowledge({question,conversationContext:{}});
    row.latency.knowledgeMs=performance.now()-kstart;row.knowledgeStatus=knowledge.status;
    row.approvedSpeech=knowledge.canonicalAnswer;row.assertionIds=knowledge.answerGeneration?.generatedFromAssertionIds;
    row.evidence=knowledge.evidence;row.answerGeneration=knowledge.answerGeneration;
    if(knowledge.status!=='ok'||!validateGroundedTranscript(knowledge,knowledge.canonicalAnswer).ok)throw new Error('KNOWLEDGE_NOT_VERIFIED');
    const tts=await request(`models/${TTS_MODEL}:generateContent`,ttsBody(knowledge.canonicalAnswer));
    row.tts={ok:tts.ok,httpStatus:tts.httpStatus,reason:tts.reason,errorStatus:tts.errorStatus};row.latency.ttsMs=tts.latencyMs;
    if(!tts.ok){dependencyFailed=true;stop=[401,403,404,429].includes(tts.httpStatus);throw new Error('TTS_UNAVAILABLE');}
    const candidate=tts.result.candidates?.[0];row.tts.finishReason=candidate?.finishReason;
    const parts=candidate?.content?.parts||[],audio=parts.filter(p=>p.inlineData?.data);
    if(candidate?.finishReason!=='STOP'||!audio.length||parts.some(p=>!p.thought&&p.text))throw new Error('TTS_INCOMPLETE_OR_UNEXPECTED_OUTPUT');
    if(audio.some(p=>!/^audio\/L16;.*rate=24000/i.test(p.inlineData.mimeType||'')))throw new Error('UNSUPPORTED_TTS_AUDIO_FORMAT');
    const pcm=Buffer.concat(audio.map(p=>Buffer.from(p.inlineData.data,'base64'))),wav=pcmWav(pcm);
    if(pcm.length>16_000_000)throw new Error('AUDIO_BUFFER_LIMIT');
    row.audioDurationSeconds=pcm.length/48000;row.pcmSha256=sha(pcm);
    row.quarantinedAudioPath=`docs/stage-9-tts-${row.id}-quarantined.wav`;await fs.writeFile(row.quarantinedAudioPath,wav,{flag:'wx'});
    const asr=await request('interactions',transcriptionBody(wav));
    row.transcription={ok:asr.ok,httpStatus:asr.httpStatus,reason:asr.reason,errorStatus:asr.errorStatus,mode:'verbatim',expectedTextSupplied:false};
    row.latency.transcriptionMs=asr.latencyMs;
    if(!asr.ok){dependencyFailed=true;stop=[401,403,404,429].includes(asr.httpStatus);throw new Error('TRANSCRIPTION_UNAVAILABLE');}
    row.transcription.status=asr.result.status;
    row.transcript=transcriptionText(asr.result);
    row.transcription.responseShape={keys:Object.keys(asr.result),steps:(asr.result.steps||[]).map(s=>({type:s.type,contentTypes:(s.content||[]).map(c=>c.type)}))};
    if(!row.transcript){dependencyFailed=true;throw new Error('EMPTY_OR_INCOMPLETE_TRANSCRIPTION');}
    const vstart=performance.now();
    row.validation=releaseDecision(knowledge,row.transcript,{ttsComplete:true,transcriptionComplete:true,audioBytes:pcm.length});
    row.latency.validationMs=performance.now()-vstart;
    if(row.validation.ok){
      row.approvedAudioPath=`docs/stage-9-tts-${row.id}-approved.wav`;
      await fs.writeFile(row.approvedAudioPath,wav,{flag:'wx'});
      row.releasedBytes=pcm.length;row.passed=true;row.latency.totalGroundedAudioMs=performance.now()-start;
    }
  }catch(e){row.rejection=e.message?.match(/^[A-Z_]+$/)?e.message:'DIAGNOSTIC_ERROR';}
  row.latency.totalAttemptMs=performance.now()-start;
  dependencyFailures=dependencyFailed?dependencyFailures+1:0;
  report.cases.push(row);await fs.writeFile(destination,JSON.stringify(report,null,2));
  console.log(JSON.stringify(row));
  if(stop||dependencyFailures>=2){report.stoppedEarly=true;report.stopReason=stop?'MODEL_ACCESS_OR_RATE_LIMIT':'REPEATED_DEPENDENCY_FAILURE';break;}
}
report.passed=report.cases.filter(c=>c.passed).length;report.rejected=report.cases.length-report.passed;
report.notRun=10-report.cases.length;report.productionRecommendation='NOT_APPROVED';
await fs.writeFile(destination,JSON.stringify(report,null,2));
console.log(JSON.stringify({passed:report.passed,rejected:report.rejected,notRun:report.notRun,stopReason:report.stopReason}));
if(report.rejected||report.notRun)process.exitCode=1;
