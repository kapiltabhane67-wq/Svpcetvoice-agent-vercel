import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import dotenv from 'dotenv';
import {transcribeDiagnosticWav} from './diagnosticPcm.js';
import {validateGroundedTranscript} from '../../client/src/voice/evidenceGate.js';
dotenv.config({path:new URL('../.env',import.meta.url),quiet:true});
const input=path.resolve(process.argv.find(v=>v.startsWith('--input='))?.slice(8)||'docs/stage-9-pcm-validation-repetitions.json');
const output=path.resolve(process.argv.find(v=>v.startsWith('--report='))?.slice(9)||'docs/stage-9-pcm-independent-comparison.json');
const model=process.argv.find(v=>v.startsWith('--model='))?.slice(8);
if(!model)throw new Error('An explicit diagnostic model is required; production configuration is never changed.');
const source=JSON.parse(await fs.readFile(input,'utf8'));
const selectedLabels=process.argv.find(v=>v.startsWith('--labels='))?.slice(9).split(',');
const report={stage:9,kind:'saved_pcm_blind_transcription_comparison',createdAt:new Date().toISOString(),model,
  sourceReport:input,productionPlayback:false,liveGateBypass:false,results:[]};
for(const c of source.cases.filter(c=>!selectedLabels||selectedLabels.includes(c.label))){
  const wavPath=path.resolve(c.quarantinedAudioPath);
  if(!wavPath.startsWith(path.dirname(input)+path.sep)||!wavPath.endsWith('-quarantined.wav'))throw new Error('Invalid diagnostic audio path');
  const wav=await fs.readFile(wavPath);
  const digest=createHash('sha256').update(wav.subarray(44)).digest('hex');
  if(digest!==c.pcmSha256)throw new Error('Diagnostic PCM hash mismatch');
  const independent=await transcribeDiagnosticWav(wav,{diagnosticModel:model});
  const expected={status:c.status,canonicalAnswer:c.expectedSpeech,answerGeneration:c.answerGeneration,
    facts:c.assertionIds.map(assertionId=>({assertionId}))};
  const validation=independent.status==='ok'?validateGroundedTranscript(expected,independent.transcript):{ok:false,reason:'INDEPENDENT_TRANSCRIPTION_UNAVAILABLE'};
  const row={label:c.label,question:c.question,approvedSpeech:c.expectedSpeech,liveTranscript:c.outputTranscript,
    liveValidation:c.validation,independent,independentValidation:validation,pcmSha256:digest,
    sameAudioVerified:true,audioEligibleForRelease:Boolean(c.liveGateEligible&&validation.ok),
    diagnosticReleasePerformed:false,quarantinedAudioPath:wavPath,
    estimatedSequentialEligibilityMs:c.liveGateEligible&&validation.ok?
      c.latency.totalMs-c.latency.independentPcmVerificationMs+independent.latencyMs:null};
  // No audio release from this comparison, even if independent transcription agrees.
  report.results.push(row);await fs.writeFile(output,JSON.stringify(report,null,2));
  console.log(JSON.stringify(row));
}
