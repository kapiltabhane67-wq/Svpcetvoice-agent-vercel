import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
const root=path.resolve('docs');
const live=JSON.parse(await fs.readFile(path.join(root,'stage-9-pcm-validation-repetitions.json'),'utf8'));
const pcm=JSON.parse(await fs.readFile(path.join(root,'stage-9-pcm-independent-comparison.json'),'utf8'));
if(live.cases.length!==14||pcm.results.length!==14)throw new Error('All fourteen cases must finish before summarizing.');
const rows=[];
for(const c of live.cases){
  const p=pcm.results.find(p=>p.label===c.label);
  if(!p||p.pcmSha256!==c.pcmSha256)throw new Error('PCM provenance mismatch');
  const userMs=c.timeline.find(e=>e.event==='user_input')?.ms;
  const completeMs=c.timeline.find(e=>e.event==='turn_complete')?.ms;
  const generationMs=c.timeline.find(e=>e.event==='generation_complete')?.ms;
  const eligible=c.liveGateEligible&&p.independentValidation.ok&&!c.interrupted&&!c.cancelled&&!c.preToolAudioChunks;
  let releasedBytes=0,approvedPath=null;
  if(eligible){
    const input=path.resolve(p.quarantinedAudioPath);
    if(!input.startsWith(root+path.sep)||!input.endsWith('-quarantined.wav'))throw new Error('Invalid quarantine path');
    const wav=await fs.readFile(input);
    if(createHash('sha256').update(wav.subarray(44)).digest('hex')!==p.pcmSha256)throw new Error('PCM changed');
    approvedPath=path.join(root,`stage-9-dual-validated-${c.label}.wav`);
    await fs.writeFile(approvedPath,wav);releasedBytes=wav.length-44;
  }
  rows.push({label:c.label,question:c.question,canonicalContractValid:c.canonicalContractValid,
    liveCompleteExact:c.validation.ok,livePrefixOnly:!c.validation.ok&&c.expectedSpeech.startsWith(c.outputTranscript)&&c.outputTranscript.length<50,
    pcmTranscriptionAvailable:p.independent.status==='ok',pcmCompleteExact:p.independentValidation.ok,
    pcmRequiresReview:p.independent.status==='ok'&&!p.independentValidation.ok,
    audioEligibleForDiagnosticRelease:Boolean(eligible),releasedBytes,approvedDiagnosticWav:approvedPath,
    latency:{knowledgeMs:c.latency.knowledgeMs,toolRoundTripMs:c.latency.toolRoundTripMs,
      generationMs:c.latency.liveGenerationMs,turnCompleteDelayMs:c.latency.turnCompleteDelayMs,
      validationMs:c.latency.validationMs,independentPcmVerificationMs:p.independent.latencyMs,
      liveGateEligibilityMs:c.liveGateEligible?completeMs-userMs+c.validationMs:null,
      estimatedDualEligibilityMs:eligible?completeMs-userMs+c.validationMs+p.independent.latencyMs:null,
      estimatedGenerationCompleteDualEligibilityMs:eligible?generationMs-userMs+c.validationMs+p.independent.latencyMs:null},
    unchangedAfterGenerationComplete:c.atGenerationComplete.transcript===c.outputTranscript&&c.atGenerationComplete.audioChunks===c.audioChunks});
}
const summary={stage:9,scope:'diagnostic only',provider:'existing Gemini',recognitionModel:pcm.model,
  estimatesAreNotLiveReleaseMeasurements:true,releaseSink:'verified diagnostic WAV files, never production playback',rows,
  counts:{sessions:rows.length,canonicalContractsPassing:rows.filter(r=>r.canonicalContractValid).length,
    livePass:rows.filter(r=>r.liveCompleteExact).length,livePrefixFailures:rows.filter(r=>r.livePrefixOnly).length,
    independentAvailable:rows.filter(r=>r.pcmTranscriptionAvailable).length,independentExact:rows.filter(r=>r.pcmCompleteExact).length,
    dualPass:rows.filter(r=>r.audioEligibleForDiagnosticRelease).length,blocked:rows.filter(r=>!r.audioEligibleForDiagnosticRelease).length,
    releasedPcmBytes:rows.reduce((n,r)=>n+r.releasedBytes,0)},
  productionIntegrationRecommended:false};
await fs.writeFile(path.join(root,'stage-9-validation-pcm-summary.json'),JSON.stringify(summary,null,2));
console.log(JSON.stringify(summary,null,2));
