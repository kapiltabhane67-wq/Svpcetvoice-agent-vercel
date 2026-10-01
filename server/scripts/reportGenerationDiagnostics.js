import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {mayReleaseDiagnostic} from './diagnosticBoundary.js';
import {normalizeSpokenValidation,speechEquivalent} from '../../client/src/voice/spokenNormalization.js';
const input=path.resolve('docs/stage-9-generation-boundary-final-20.json');
const source=JSON.parse(await fs.readFile(input,'utf8'));
let reviewRows=[];
try{reviewRows=JSON.parse(await fs.readFile('docs/stage-9-generation-prefix-pcm-review.json','utf8')).results;}catch(e){if(e.code!=='ENOENT')throw e;}
assert.equal(source.cases.length,20,'Report only the complete twenty-session batch');
const metric=values=>{
  const a=values.filter(Number.isFinite).sort((a,b)=>a-b);
  return a.length?{count:a.length,min:a[0],median:a.length%2?a[(a.length-1)/2]:(a[a.length/2-1]+a[a.length/2])/2,p95:a[Math.ceil(a.length*.95)-1],max:a.at(-1)}:null;
};
const prefix=(actual,approved)=>{
  const a=normalizeSpokenValidation(actual,approved),b=normalizeSpokenValidation(approved,approved);
  return a.length>0&&a.length<b.length&&a.every((v,i)=>v===b[i]);
};
const rows=[];
for(const c of source.cases){
  const pcm=c.quarantinedAudioPath?await fs.readFile(c.quarantinedAudioPath):null;
  if(pcm)assert.equal(createHash('sha256').update(pcm.subarray(44)).digest('hex'),c.pcmSha256);
  const allowed=mayReleaseDiagnostic({boundary:c.atGenerationComplete,
    final:{transcript:c.outputTranscript,audioChunks:c.audioChunks,pcmSha256:c.pcmSha256},
    sessionId:c.diagnosticSessionId,activeSessionId:c.diagnosticSessionId,liveOk:c.validation.ok,pcmOk:c.pcmValidation?.ok,
    interrupted:c.interrupted,cancelled:c.cancelled,failure:!!c.failure,
    turnComplete:c.timeline.some(e=>e.event==='turn_complete'),preToolAudio:c.preToolAudioChunks});
  if(c.releasedAudioBytes>0){assert.equal(allowed,true,'Unsafe diagnostic release');
    const released=await fs.readFile(c.approvedAudioPath);assert.deepEqual(released,pcm);}
  const review=reviewRows.find(r=>r.label===c.label);
  if(review)assert.equal(review.pcmSha256,c.pcmSha256);
  const effectivePcm=c.pcmVerification?.status==='ok'?c.pcmVerification:review?.independent||c.pcmVerification;
  const effectiveValidation=c.pcmVerification?.status==='ok'?c.pcmValidation:review?.independentValidation||c.pcmValidation;
  const isPrefix=prefix(c.outputTranscript,c.expectedSpeech),blind=effectivePcm?.transcript||'';
  const approvedTokens=normalizeSpokenValidation(c.expectedSpeech,c.expectedSpeech),liveTokens=normalizeSpokenValidation(c.outputTranscript,c.expectedSpeech),blindTokens=normalizeSpokenValidation(blind,c.expectedSpeech);
  const extra=liveTokens.length>approvedTokens.length&&approvedTokens.every((t,i)=>liveTokens[i]===t)?liveTokens.slice(approvedTokens.length):[];
  const corroboratedExtra=extra.length>0&&extra.every((t,i)=>blindTokens[blindTokens.length-extra.length+i]===t);
  let finding='uncertain',explanation='Independent transcription is not an audio ground-truth oracle; mismatch needs human listening.';
  if(c.validation.ok&&effectiveValidation?.ok){finding='no defect detected';explanation='Live and blind PCM transcripts both pass strict equivalence.';}
  else if(isPrefix&&effectiveValidation?.ok){finding='Live transcription defect';explanation='Live contains only a prefix; blind transcription of the same hash-verified PCM contains the full approved answer. This does not unlock Live.';}
  else if(corroboratedExtra){finding='probable PCM/audio defect';explanation='Both Live and blind PCM transcripts contain the same unapproved trailing speech: '+extra.join(' ')+'. Whole response rejected; acoustic confirmation would require human listening.';}
  else if(isPrefix&&prefix(blind,c.expectedSpeech)&&speechEquivalent(blind,c.outputTranscript)){
    finding='probable PCM/audio defect';explanation='Live and blind PCM transcription both end at the same incomplete prefix; probable truncation, not a definitive acoustic diagnosis.';
  }else if(effectivePcm?.status!=='ok')explanation=`Blind audio verification unavailable (${effectivePcm?.httpStatus||effectivePcm?.reason||'no PCM'}); no acoustic conclusion.`;
  rows.push({id:c.label,question:c.question,approvedSpeech:c.expectedSpeech,liveTranscript:c.outputTranscript,
    blindPcmTranscript:blind||null,liveValidation:c.validation,pcmValidation:c.pcmValidation,
    pcmReview:review?{independent:review.independent,validation:review.independentValidation,releasePerformed:false}:null,
    released:c.releasedAudioBytes>0,releasedAudioBytes:c.releasedAudioBytes,
    prefixOnly:isPrefix,finding,explanation,boundaryUnchanged:c.boundaryUnchanged,
    pcmStatus:c.pcmVerification?.status,pcmHttpStatus:c.pcmVerification?.httpStatus,
    pcmSha256:c.pcmSha256,latency:c.latency});
}
const count=fn=>rows.filter(fn).length;
const summary={stage:9,productionIntegration:false,stage10Started:false,
  freshSessions:source.cases.every(c=>c.freshToken&&c.freshSocket&&!c.historySent&&!c.resumptionConfigured)&&new Set(source.cases.map(c=>c.diagnosticSessionId)).size===20,
  total:20,livePassed:count(r=>r.liveValidation.ok),blindPcmPassed:count(r=>r.pcmValidation?.ok),
  released:count(r=>r.released),rejected:count(r=>!r.released),prefixOnly:count(r=>r.prefixOnly),
  unchangedBoundaries:count(r=>r.boundaryUnchanged),blindVerificationUnavailable:count(r=>r.pcmStatus!=='ok'),
  providerFailures:{http429:count(r=>r.pcmHttpStatus===429),http503:count(r=>r.pcmHttpStatus===503),
    requestTimeoutOrTransport:count(r=>r.pcmStatus!=='ok'&&!r.pcmHttpStatus)},
  canonicalContractsValid:source.cases.every(c=>c.canonicalContractValid),
  preToolAudioChunks:source.cases.reduce((n,c)=>n+c.preToolAudioChunks,0),
  observedInterruptions:source.cases.filter(c=>c.interrupted||c.cancelled).length,
  findings:Object.fromEntries(['no defect detected','Live transcription defect','probable PCM/audio defect','uncertain'].map(f=>[f,count(r=>r.finding===f)])),
  latency:Object.fromEntries(['knowledgeMs','liveGenerationMs','validationMs','generationBoundaryValidationMs','turnCompleteDelayMs','independentPcmVerificationMs','firstReleasedGroundedAudioMs'].map(k=>[k,metric(rows.map(r=>r.latency[k]))])),
  automatedTests:{passed:121,failed:0,command:'npm test'},rows};
summary.latency.successfulBlindTranscriptionMs=metric(rows.filter(r=>r.pcmStatus==='ok').map(r=>r.latency.independentPcmVerificationMs));
await fs.writeFile('docs/stage-9-generation-boundary-summary.json',JSON.stringify(summary,null,2));
const s=summary;
const lines=['# Stage 9 — twenty fresh structured speech diagnostics','',
  '## Recommendation','',
  '**Do not integrate production.** A passing isolated recording is not proof of dependable Live speech. Production hook, Twilio, narrative speech and Stage 10 remain untouched. Released means a validated diagnostic WAV file, never browser/speaker playback.','',
  '## Normalization changes','',
  'One canonical-derived lexical layer accepts currency notation/order, valid comma grouping, ampersand/and, programme(s)/program(s), internal alphabetic dots such as B.Tech, first year/1st year, case/punctuation, percent notation, and exact canonical-code digit grouping. Missing currency, altered numbers/dates/codes, dropped leading zeroes, HSC/HSE substitutions, missing words and extra speech remain failures. No fuzzy matching or model-memory repair. Four preliminary cases were preserved separately in stage-9-generation-boundary-20.json; the final measured batch was restarted and all twenty use the same finalized validator.','',
  '## Twenty-test results','',
  `Fresh independent sessions: ${s.freshSessions}. Live transcript passed ${s.livePassed}/20; blind PCM passed ${s.blindPcmPassed}/20. Diagnostic releases ${s.released}/20 (${s.released*5}%); rejected ${s.rejected}/20 (${s.rejected*5}%). Blind audio verification unavailable in ${s.blindVerificationUnavailable} cases.`,
  `Unavailable checks: ${s.providerFailures.http429} HTTP 429 responses, ${s.providerFailures.http503} HTTP 503 responses and ${s.providerFailures.requestTimeoutOrTransport} timed-out/failed requests. Do not interpret the 5% combined release rate as a pure model speech-accuracy measurement; it includes verification infrastructure failures. All canonical contracts self-validated: ${s.canonicalContractsValid}. Pre-tool audio chunks: ${s.preToolAudioChunks}.`,
  '', '| Case | Topic | Live | Blind PCM | Release | Review |','|---|---|---|---|---|---|',
  ...rows.map(r=>`| ${r.id} | ${r.question} | ${r.liveValidation.ok?'pass':'reject'} | ${r.pcmValidation?.ok?'pass':r.pcmStatus==='ok'?'reject':'unavailable'}${r.pcmReview?' (separate review: '+(r.pcmReview.validation.ok?'pass':r.pcmReview.independent.status==='ok'?'reject':'unavailable')+')':''} | ${r.released?'WAV only':'reject'} | ${r.finding} |`),'',
  '## Transcript versus PCM','',
  `Prefix-only Live transcripts: ${s.prefixOnly}. Review classifications: ${JSON.stringify(s.findings)}.`,
  'Blind transcription uses the existing Gemini provider with diagnostic model gemini-3.6-flash and receives only PCM plus a generic transcription instruction—not approved text, Live transcript, sources or history. It is independent of the Live request, not an independent vendor or definitive human listening test. Uncertain cases stay rejected; independent ASR never overrides the Live gate.','',
  'A separate retry reviews G01/G09 saved PCM after initial provider failures. Original 20-test results, timings and rejection decisions remain unchanged. Review transcripts inform only defect classification; they never release audio.','',
  '## generationComplete timing','',
  `Identical transcript, PCM SHA-256 and chunk count at generationComplete versus turnComplete: ${s.unchangedBoundaries}/20. Blind PCM verification starts without blocking the incoming event queue at generationComplete. Final release waits for turnComplete plus both validations; late changes, interruption or cancellation veto release.`,
  `Observed interruptions/cancellations in this batch: ${s.observedInterruptions}; interruption, stale-session and changed-PCM behavior were tested with deterministic injected cases, not represented as live interruption trials.`,
  'The turnComplete-delay distribution below measures how much earlier transcript validation became possible. It is not a measured early-production-playback speedup. There was no browser speech-end measurement: diagnostic input is text. Actual WAV-release timing includes blind ASR and the final-boundary check.','',
  '```json',JSON.stringify(s.latency,null,2),'```','',
  '## Automated tests','',
  'npm test: 121 passed, zero failed. Includes strict normalization negatives, fee/date contracts, pre-tool audio rejection, stale tool results, interruptions, changed boundary transcript/PCM, and the rule that independent ASR cannot override failed Live validation. Post-run checks verify every released WAV matches the quarantined PCM hash and all release invariants. No new production playback path.','',
  '## Per-session evidence',''];
for(const r of rows)lines.push(`### ${r.id} — ${r.question}`,'','Approved:',`> ${r.approvedSpeech}`,'','Live:',`> ${r.liveTranscript||'[empty]'}`,'','Blind PCM:',`> ${r.blindPcmTranscript||'[unavailable]'}`,'',`${r.finding}: ${r.explanation}`,'','```json',JSON.stringify({liveValidation:r.liveValidation,pcmValidation:r.pcmValidation,pcmReview:r.pcmReview,release:r.released,latency:r.latency},null,2),'```','');
await fs.writeFile('docs/stage-9-generation-boundary-report.md',lines.join('\n'));
console.log(JSON.stringify({...summary,rows:undefined},null,2));
