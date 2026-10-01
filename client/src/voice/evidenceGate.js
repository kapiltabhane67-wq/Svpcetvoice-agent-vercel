import {speechContains,speechEquivalent,SPOKEN_NORMALIZATION_VERSION} from './spokenNormalization.js';
const STATUSES = new Set(['ok','needs_clarification','not_found','historical_only','low_confidence','conflict','service_unavailable','restricted']);
const CASUAL = /^(?:hi|hello|hey|thanks?(?: you)?|thank you|bye|goodbye|okay|ok|yes|no|sure|alright|got it)[.!?\s]*$/i;


const SAFE_STATUS_SPEECH=Object.freeze({
  not_found:"I don't have a verified SVPCET record for that specific detail right now.",
  low_confidence:'I cannot confirm that detail from the available verified information.',
  conflict:'The available official information conflicts. I cannot choose a value.',
  service_unavailable:'The knowledge service is temporarily unavailable. Please try again.',
  restricted:'I cannot share private applicant records.'
});
export function approvedPocSpeech(result) {
  if(result?.status==='needs_clarification')return result.clarification||null;
  if(SAFE_STATUS_SPEECH[result?.status])return SAFE_STATUS_SPEECH[result.status];
  if(['ok','historical_only'].includes(result?.status))return result.canonicalAnswer||null;
  return null;
}

export function requiresSvpcetKnowledge(transcript) {
  const value=String(transcript||'').trim();
  return !value || !CASUAL.test(value);
}

export function criticalValues(result) {
  const ids=result?.answerGeneration?.generatedFromAssertionIds;
  const expectations=result?.answerGeneration?.validationExpectations;
  const factIds=new Set((result?.facts||[]).map(f=>f.assertionId));
  if(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length||
      !Array.isArray(expectations)||expectations.length!==ids.length||
      new Set(expectations.map(e=>e?.assertionId)).size!==ids.length||
      ids.some(id=>!factIds.has(id))||expectations.some(e=>!ids.includes(e?.assertionId)||
        typeof e.formattedText!=='string'||!e.formattedText.trim()||!speechContains(result.canonicalAnswer,e.formattedText,result.canonicalAnswer)))
    throw new Error('invalid_validation_provenance');
  return expectations.map(e=>e.formattedText);
}

export function validateGroundedTranscript(result,transcript) {
  if(!result||!STATUSES.has(result.status))return {ok:false,reason:'invalid_knowledge_result'};
  const text=String(transcript||'').trim();
  if(!text)return {ok:false,reason:'missing_output_transcription'};
  const approved=approvedPocSpeech(result);
  if(!approved)return {ok:false,reason:'approved_speech_unavailable'};
  let expectations=[];
  if(result.status==='ok'||result.status==='historical_only') {
    try{expectations=criticalValues(result);}catch{return {ok:false,reason:'invalid_validation_provenance'};}
    const missing=expectations.filter(value=>!speechContains(text,value,approved));
    if(missing.length)return {ok:false,reason:'critical_value_changed_or_missing',missing};
  }
  const required={needs_clarification:/which|what|please (?:tell|specify|clarify)|asking/i,
    not_found:/verified|confirmed|do(?:n't| not) have|not available/i,
    historical_only:/historical|older|previous|20\d{2}[-–]\d{2}/i,
    low_confidence:/cannot confirm|not enough|limited|reconfirm|uncertain/i,
    conflict:/conflict|differ|disagree|inconsistent/i,
    service_unavailable:/temporar|try again|unavailable/i,
    restricted:/cannot (?:provide|share)|private|restricted/i};
  if(required[result.status]&&!required[result.status].test(text))return {ok:false,reason:`unsafe_${result.status}_wording`};
  if(!speechEquivalent(text,approved))
    return {ok:false,reason:'output_differs_from_approved_speech'};
  return {ok:true,criticalValues:expectations,normalizationVersion:SPOKEN_NORMALIZATION_VERSION};
}

export function createEvidenceGate({now=()=>performance.now(),onRelease=()=>{},onDiscard=()=>{},onMetric=()=>{},maxAudioCharacters=8_000_000}={}) {
  let turn,sequence=0;
  const reset=()=>{turn={id:++sequence,input:'',output:'',audio:[],knowledge:null,pendingToken:null,audioCharacters:0,overflow:false,
    callStartedAt:null,knowledgeAt:null,firstOutputAt:null,firstAudioAt:null,preKnowledgeAudioChunks:0,startedAt:now()};};
  reset(); // No implicit permission to speak before the first identified user turn.
  return {
    beginUserTurn(){reset(false);},
    input(text){turn.input=`${turn.input} ${text||''}`.trim();},
    knowledgeStarted(){turn.callStartedAt??=now();turn.preKnowledgeAudioChunks+=turn.audio.length;turn.audio=[];turn.audioCharacters=0;turn.output='';turn.knowledge=null;turn.firstOutputAt=null;turn.firstAudioAt=null;turn.pendingToken=Object.freeze({turnId:turn.id,requestId:++sequence});return turn.pendingToken;},
    knowledgeResolved(result,token){if(!token||token!==turn.pendingToken)return false;turn.pendingToken=null;turn.preKnowledgeAudioChunks+=turn.audio.length;turn.audio=[];turn.audioCharacters=0;turn.output='';turn.firstOutputAt=null;turn.firstAudioAt=null;turn.knowledge=result;turn.knowledgeAt=now();return true;},
    audio(data){if(turn.overflow)return;turn.audioCharacters+=String(data).length;if(turn.audioCharacters>maxAudioCharacters){turn.overflow=true;turn.audio=[];return;}turn.firstAudioAt??=now();turn.audio.push(data);},
    output(text){turn.firstOutputAt??=now();turn.output+=text||'';},
    interrupt(){const count=turn.audio.length;reset();onDiscard({reason:'interrupted',count});},
    complete() {
      const factual=requiresSvpcetKnowledge(turn.input);
      let validation={ok:true};
      if(turn.knowledge)validation=validateGroundedTranscript(turn.knowledge,turn.output);
      else if(factual)validation={ok:false,reason:'mandatory_retrieval_missing'};
      else if(requiresSvpcetKnowledge(turn.output))validation={ok:false,reason:'non_casual_output_requires_evidence'};
      if(turn.overflow)validation={ok:false,reason:'audio_buffer_limit'};
      if(validation.ok)turn.audio.forEach(onRelease);
      else onDiscard({reason:validation.reason,count:turn.audio.length,missing:validation.missing||[]});
      const metric={factual,verified:Boolean(turn.knowledge),released:validation.ok,audioChunks:turn.audio.length,
        discardedPreKnowledgeAudioChunks:turn.preKnowledgeAudioChunks,reason:validation.reason||null,userSpeechEndAt:turn.startedAt,knowledgeRequestAt:turn.callStartedAt,
        knowledgeResponseAt:turn.knowledgeAt,firstGroundedOutputAt:validation.ok?turn.firstOutputAt:null,
        firstGroundedAudioAt:validation.ok?now():null};
      onMetric(metric);reset(false);return metric;
    },
    snapshot(){return {...turn,audio:[...turn.audio]};}
  };
}

export const KNOWLEDGE_RESULT_STATUSES=Object.freeze([...STATUSES]);
