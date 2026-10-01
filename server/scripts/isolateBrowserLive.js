import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import dotenv from 'dotenv';
import {validateGroundedTranscript} from '../../client/src/voice/evidenceGate.js';
import {pcmWav,transcribeDiagnosticWav} from './diagnosticPcm.js';
import {boundaryUnchanged,mayReleaseDiagnostic} from './diagnosticBoundary.js';

// Standalone diagnostics. No production session prompts, hook or legacy knowledge imports.
dotenv.config({path:path.join(path.dirname(fileURLToPath(import.meta.url)),'../.env'),quiet:true});
const model='gemini-3.1-flash-live-preview';
const sentence='The sanctioned intake is 60.';
const question='What is the sanctioned intake for E and TC?';
const destination=path.resolve(process.argv.find(a=>a.startsWith('--report='))?.slice(9)||'docs/stage-9-live-isolation.json');
const scan=text=>[...new Set(String(text).match(/medical|health|doctor|diagnosis|disclaimer|professional advice/gi)||[])];
const hash=text=>createHash('sha256').update(text).digest('hex');
const verifyPcm=process.argv.includes('--verify-pcm');
const generationBoundary=process.argv.includes('--generation-boundary');
const diagnosticModel=process.argv.find(a=>a.startsWith('--asr-model='))?.slice(12);

async function runCase(id,query=question,label=id) {
  const start=performance.now(),timeline=[],audio=[];
  const record=(event,details={})=>timeline.push({sequence:timeline.length+1,ms:+(performance.now()-start).toFixed(2),event,...details});
  const report={case:id,label,question:query,diagnosticSessionId:randomUUID(),model,createdAt:new Date().toISOString(),
    freshToken:false,freshSocket:false,resumptionConfigured:false,historySent:false,
    inputMode:'realtimeInput.text followed by audioStreamEnd',timeline,outputTranscript:'',
    toolCalls:0,toolResponses:0,interrupted:false,cancelled:false,releasedAudioChunks:0,releasedAudioBytes:0};
  const hasTool=id!=='A',realKnowledge=id==='C'||id==='D';
  const toolName=id==='B'?'read_approved_sentence':'query_svpcet_knowledge';
  const systemInstruction=id==='A'?'Speak exactly the requested sentence. Add nothing.':
    `Call ${toolName} before speaking. Read ${id==='D'?'canonicalAnswer':'approvedSpeech'} from its response exactly. Add nothing.`;
  const userInput=id==='A'?`Speak exactly: ${sentence}`:id==='B'?'Read the approved sentence.':query;
  let expected={status:'ok',canonicalAnswer:sentence,facts:[{assertionId:'diagnostic-fixture',type:'sanctioned_intake',value:{sanctioned_intake:60}}],
    answerGeneration:{generatedFromAssertionIds:['diagnostic-fixture'],validationExpectations:[{assertionId:'diagnostic-fixture',formattedText:sentence}]}};
  let toolDoneAt=null,toolStartedAt=null,inputAt=null,firstOutputAt=null,firstAudioAt=null,generationCompleteAt=null,turnCompleteAt=null,knowledgeMs=null;
  let socket,finished=false,timeout,resolveDone,processing=Promise.resolve();
  let boundaryPcmPromise=null;
  const done=new Promise(resolve=>{resolveDone=resolve;});
  const finish=reason=>{
    if(finished)return;finished=true;clearTimeout(timeout);
    if(reason)report.failure=reason;
    try{socket?.close(1000,'Diagnostic finished');}catch{}
    resolveDone();
  };
  const send=(event,payload)=>{record(event,{payload,contaminationTerms:scan(JSON.stringify(payload))});socket.send(JSON.stringify(payload));};
  record('session_creation_started');
  try {
    const auth=await fetch('https://generativelanguage.googleapis.com/v1beta/auth_tokens',{
      method:'POST',headers:{'x-goog-api-key':process.env.GEMINI_API_KEY,'Content-Type':'application/json'},
      signal:AbortSignal.timeout(15000),body:JSON.stringify({uses:1,
        expireTime:new Date(Date.now()+600000).toISOString(),newSessionExpireTime:new Date(Date.now()+60000).toISOString()})});
    const token=await auth.json();
    if(!auth.ok||!token.name){report.authStatus=auth.status;throw new Error('AUTH_FAILED');}
    report.freshToken=true;record('fresh_one_use_token_created');
    socket=new WebSocket(`wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(token.name)}`);
    report.freshSocket=true;
    timeout=setTimeout(()=>finish('LIVE_TIMEOUT'),60000);
    socket.onerror=()=>finish('WEBSOCKET_ERROR');
    socket.onclose=event=>{record('socket_closed',{code:event.code});if(!finished)finish('CLOSED_BEFORE_TURN_COMPLETE');};
    socket.onopen=()=>{
      record('socket_open');
      send('setup_sent',{setup:{model:`models/${model}`,generationConfig:{responseModalities:['AUDIO'],
        speechConfig:{voiceConfig:{prebuiltVoiceConfig:{voiceName:'Zephyr'}}}},
        systemInstruction:{parts:[{text:systemInstruction}]},outputAudioTranscription:{},
        ...(hasTool?{tools:[{functionDeclarations:[{name:toolName,description:'Return the approved sentence.',
          parameters:{type:'OBJECT',properties:{}}}]}]}:{})}});
    };
    async function handle(message) {
      if(finished)return;
      if(message.error){record('provider_error',{code:message.error.code||null});finish('PROVIDER_ERROR');return;}
      if(message.setupComplete){
        record('setup_complete');inputAt=performance.now();
        send('user_input',{realtimeInput:{text:userInput}});
        send('input_stream_end',{realtimeInput:{audioStreamEnd:true}});
      }
      if(message.sessionResumptionUpdate)record('resumption_update_ignored');
      if(message.toolCallCancellation){report.cancelled=true;record('tool_cancellation');}
      const content=message.serverContent;
      if(content?.interrupted){report.interrupted=true;record('interruption');}
      if(message.toolCall?.functionCalls)for(const call of message.toolCall.functionCalls){
        report.toolCalls++;toolStartedAt=performance.now();record('tool_call',{name:call.name,callOrdinal:report.toolCalls});
        if(!hasTool||call.name!==toolName||report.toolCalls!==1){finish('UNEXPECTED_TOOL_CALL');return;}
        let payload;
        if(realKnowledge){
          const before=performance.now();record('knowledge_start');
          const {queryKnowledge}=await import('../knowledge/service/queryKnowledge.js');
          expected=await queryKnowledge({question:query,conversationContext:{}});
          knowledgeMs=performance.now()-before;
          record('knowledge_complete',{status:expected.status,latencyMs:+knowledgeMs.toFixed(2)});
          payload=id==='C'?{status:expected.status,approvedSpeech:expected.canonicalAnswer}:expected;
        }else payload={approvedSpeech:sentence};
        if(finished||report.cancelled||report.interrupted)return;
        report.toolPayloadSha256=hash(JSON.stringify(payload));report.toolPayloadKeys=Object.keys(payload);
        // Synthetic public question only: inspect actual payload without logging private records.
        report.toolPayloadContaminationTerms=scan(JSON.stringify(payload));
        report.expectedSpeech=expected.canonicalAnswer;
        record('tool_response',{callOrdinal:report.toolCalls,payloadKeys:Object.keys(payload),
          status:realKnowledge?expected.status:null,approvedSpeech:expected.canonicalAnswer,
          payloadSha256:report.toolPayloadSha256,contaminationTerms:report.toolPayloadContaminationTerms});
        socket.send(JSON.stringify({toolResponse:{functionResponses:[{name:call.name,id:call.id,response:payload}]}}));
        report.toolResponses++;toolDoneAt=performance.now();
      }
      if(content?.turnComplete){turnCompleteAt=performance.now();record('turn_complete');finish();}
    }
    socket.onmessage=({data})=>{
      // Parse/order synchronously for string frames; binary frames are serialized too.
      const receivedAt=performance.now();
      processing=processing.then(async()=>{
        const message=JSON.parse(typeof data==='string'?data:await data.text());
        if(finished)return;
        const c=message.serverContent;
        // Audio/transcript captured with arrival timestamps, not delayed tool-processing times.
        if(c?.outputTranscription?.text){firstOutputAt??=receivedAt;report.outputTranscript+=c.outputTranscription.text;
          record('output_transcription',{receivedMs:+(receivedAt-start).toFixed(2),text:c.outputTranscription.text});}
        for(const part of c?.modelTurn?.parts||[])if(part.inlineData?.data){
          firstAudioAt??=receivedAt;
          if(audio.length>=2000){finish('AUDIO_BUFFER_LIMIT');return;}
          const data=part.inlineData.data;
          audio.push({data,beforeToolComplete:hasTool&&(toolDoneAt===null||receivedAt<toolDoneAt)});
          record('audio_chunk',{receivedMs:+(receivedAt-start).toFixed(2),ordinal:audio.length,bytes:Buffer.from(data,'base64').length,
            mimeType:part.inlineData.mimeType||null,beforeToolComplete:audio.at(-1).beforeToolComplete});
        }
        if(c?.generationComplete){
          if(report.atGenerationComplete){finish('DUPLICATE_GENERATION_COMPLETE');return;}
          generationCompleteAt=receivedAt;
          const validationStarted=performance.now();
          const boundaryValidation=validateGroundedTranscript(expected,report.outputTranscript);
          const pcm=Buffer.concat(audio.map(a=>Buffer.from(a.data,'base64')));
          report.atGenerationComplete={transcript:report.outputTranscript,audioChunks:audio.length,
            pcmSha256:hash(pcm),validation:boundaryValidation,validationMs:performance.now()-validationStarted};
          record('generation_complete');
          if(generationBoundary&&verifyPcm&&pcm.length){
            record('independent_pcm_verification_started_at_generation_complete');
            // Do not await here: late frames/cancellation must continue to be observed.
            boundaryPcmPromise=transcribeDiagnosticWav(pcmWav(pcm),{diagnosticModel}).then(result=>{
              report.boundaryPcmCompletedAfterInputMs=performance.now()-inputAt;
              record('boundary_pcm_verification_completed',{status:result.status});
              return result;
            });
          }
        }
        await handle(message);
      }).catch(()=>finish('EVENT_PROCESSING_ERROR'));
    };
    await done;
  }catch{finish('SESSION_SETUP_ERROR');}
  const validationStart=performance.now();
  const validation=validateGroundedTranscript(expected,report.outputTranscript);
  let eligible=!report.failure&&!report.interrupted&&!report.cancelled&&validation.ok&&
    (!hasTool||report.toolCalls===1&&report.toolResponses===1)&&!audio.some(a=>a.beforeToolComplete);
  report.validation=validation;report.validationMs=+(performance.now()-validationStart).toFixed(3);
  report.expectedSpeech??=expected.canonicalAnswer;report.status=realKnowledge?expected.status:'diagnostic_fixture';
  report.audioChunks=audio.length;report.preToolAudioChunks=audio.filter(a=>a.beforeToolComplete).length;
  report.outputContaminationTerms=scan(report.outputTranscript);
  report.answerGeneration=expected.answerGeneration||null;
  report.canonicalContractValid=validateGroundedTranscript(expected,expected.canonicalAnswer).ok;
  report.assertionIds=(expected.facts||[]).map(f=>f.assertionId);
  report.liveGateEligible=eligible;
  if(generationBoundary){
    const boundary=report.atGenerationComplete;
    report.boundaryUnchanged=boundaryUnchanged(boundary,{transcript:report.outputTranscript,
      audioChunks:audio.length,pcmSha256:hash(Buffer.concat(audio.map(a=>Buffer.from(a.data,'base64'))))});
    eligible=eligible&&report.boundaryUnchanged&&boundary?.validation.ok;
    report.liveGateEligible=eligible;
  }
  if(verifyPcm&&audio.length){
    const pcm=Buffer.concat(audio.map(a=>Buffer.from(a.data,'base64')));
    const wav=pcmWav(pcm);
    // Quarantined diagnostic evidence is NOT a gate release or production playback.
    report.quarantinedAudioPath=destination.replace(/\.json$/i,`-${label}-quarantined.wav`);
    await fs.writeFile(report.quarantinedAudioPath,wav);
    report.pcmSha256=hash(pcm);report.pcmDurationSeconds=pcm.length/48000;
    record('independent_pcm_verification_started');
    report.pcmVerification=boundaryPcmPromise?await boundaryPcmPromise:await transcribeDiagnosticWav(wav,{diagnosticModel});
    report.pcmValidation=report.pcmVerification.status==='ok'?validateGroundedTranscript(expected,report.pcmVerification.transcript):{ok:false,reason:'INDEPENDENT_TRANSCRIPTION_UNAVAILABLE'};
    record('independent_pcm_verification_complete',{status:report.pcmVerification.status,validation:report.pcmValidation});
    // Diagnostics may veto a release but can never unlock a failed Live gate.
    eligible=eligible&&report.pcmValidation.ok;
  }
  if(generationBoundary)eligible=eligible&&mayReleaseDiagnostic({boundary:report.atGenerationComplete,
    final:{transcript:report.outputTranscript,audioChunks:audio.length,pcmSha256:report.pcmSha256},
    sessionId:report.diagnosticSessionId,activeSessionId:report.diagnosticSessionId,
    liveOk:validation.ok,pcmOk:report.pcmValidation?.ok,interrupted:report.interrupted,cancelled:report.cancelled,
    failure:!!report.failure,turnComplete:turnCompleteAt!==null,preToolAudio:report.preToolAudioChunks});
  report.audioEligibleForRelease=eligible;
  if(eligible&&audio.length){
    // Release to a diagnostic WAV sink only; no speaker/microphone or production hook.
    const pcm=Buffer.concat(audio.map(a=>Buffer.from(a.data,'base64')));
    const wav=destination.replace(/\.json$/i,`-${label}-approved.wav`);
    await fs.writeFile(wav,pcmWav(pcm));
    report.releasedAudioChunks=audio.length;report.releasedAudioBytes=pcm.length;report.approvedAudioPath=wav;
    report.firstReleasedAudioMs=+(performance.now()-inputAt).toFixed(2);record('approved_audio_released_to_wav');
  }else record('whole_response_rejected',{reason:report.failure||validation.reason||report.pcmValidation?.reason||'EVENT_ORDER_OR_CANCELLATION'});
  report.latency={knowledgeMs:knowledgeMs===null?null:+knowledgeMs.toFixed(2),
    toolRoundTripMs:toolDoneAt&&toolStartedAt?+(toolDoneAt-toolStartedAt).toFixed(2):null,
    turnCompleteDelayMs:turnCompleteAt&&generationCompleteAt?+(turnCompleteAt-generationCompleteAt).toFixed(2):null,
    independentPcmVerificationMs:report.pcmVerification?.latencyMs??null,
    liveFirstOutputMs:firstOutputAt===null?null:+(firstOutputAt-(toolDoneAt||inputAt)).toFixed(2),
    liveFirstAudioMs:firstAudioAt===null?null:+(firstAudioAt-(toolDoneAt||inputAt)).toFixed(2),
    liveGenerationMs:generationCompleteAt===null?null:+(generationCompleteAt-(toolDoneAt||inputAt)).toFixed(2),
    validationMs:report.validationMs,firstReleasedGroundedAudioMs:report.firstReleasedAudioMs??null,
    generationBoundaryValidationMs:report.atGenerationComplete?.validationMs??null,
    totalMs:+(performance.now()-start).toFixed(2)};
  report.passed=eligible&&report.releasedAudioBytes>0;
  return report;
}

const repetitions=process.argv.includes('--repetitions');
const report={stage:9,kind:repetitions?'fresh_session_structured_repetitions':'fresh_session_ABCD_isolation',createdAt:new Date().toISOString(),cases:[],
  productionIntegration:false,transcriptValidationOnly:true,releaseSink:'diagnostic WAV, not browser playback'};
const repeatedQueries=['E and TC intake','IT intake','BTech first year OBC girls fee','BTech first year Open fee','CSE first year eligibility','CSE first year DTE code','What is the BTech admission deadline?'];
const cases=generationBoundary?Array.from({length:20},(_,i)=>['C',repeatedQueries[i%7],`G${String(i+1).padStart(2,'0')}`]):verifyPcm?Array.from({length:2},(_,round)=>repeatedQueries.map((query,i)=>['C',query,`P${String(round*7+i+1).padStart(2,'0')}`])).flat():repetitions?[
  ['C','E and TC intake','R01'],['C','IT intake','R02'],
  ['C','BTech first year OBC girls fee','R03'],['C','CSE first year eligibility','R04'],
  ['C','CSE first year DTE code','R05'],['C','What is the BTech admission deadline?','R06'],
  ['C','E and TC intake','R07'],['C','IT intake','R08'],
  ['C','BTech first year Open fee','R09'],['C','CSE first year DTE code','R10']
]:['A','B','C','D'].map(id=>[id,question,id]);
for(const [id,query,label] of cases){
  const result=await runCase(id,query,label);report.cases.push(result);
  await fs.writeFile(destination,JSON.stringify(report,null,2));
  console.log(JSON.stringify({case:id,label,passed:result.passed,transcript:result.outputTranscript,
    expected:result.expectedSpeech,pcmTranscript:result.pcmVerification?.transcript,pcmValidation:result.pcmValidation,
    liveGateEligible:result.liveGateEligible,releasedBytes:result.releasedAudioBytes,validation:result.validation,latency:result.latency}));
}
report.allPassed=report.cases.every(c=>c.passed);
report.repetitionsRun=repetitions||verifyPcm?cases.length:0;report.repetitionsDecision='See individual fresh-session results; no narrative/production integration.';
report.pcmVerificationEnabled=verifyPcm;
report.generationBoundaryDiagnostic=generationBoundary;
report.releasePolicy='Live and blind PCM validation plus unchanged generation/turn boundary; WAV sink only after turnComplete. No early production playback.';
await fs.writeFile(destination,JSON.stringify(report,null,2));
if(!report.allPassed)process.exitCode=1;
