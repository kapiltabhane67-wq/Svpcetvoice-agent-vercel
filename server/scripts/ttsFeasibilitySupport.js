import {validateGroundedTranscript} from '../../client/src/voice/evidenceGate.js';
export const TTS_MODEL='gemini-3.1-flash-tts-preview';
export const TRANSCRIBE_MODEL='gemini-3.5-transcribe';
export function ttsBody(canonicalAnswer){
  return {contents:[{role:'user',parts:[{text:'Synthesize speech. Read only the following transcript verbatim. Add nothing.\nTRANSCRIPT:\n'+canonicalAnswer}]}],
    generationConfig:{responseModalities:['AUDIO'],speechConfig:{voiceConfig:{prebuiltVoiceConfig:{voiceName:'Zephyr'}}}}};
}
export function transcriptionBody(wav){
  return {model:TRANSCRIBE_MODEL,stream:false,store:false,
    input:[{type:'audio',mime_type:'audio/wav',data:wav.toString('base64')}],
    generation_config:{transcription_config:{mode:{type:'verbatim'}}}};
}
export function transcriptionText(result){
  if(result.status!=='completed')return '';
  const text=(result.steps||[]).filter(s=>s.type==='model_output').flatMap(s=>s.content||[])
    .filter(c=>c.type==='text').map(c=>c.text||'').join('');
  if(typeof result.output_text==='string'){
    if(text&&text!==result.output_text)throw new Error('AMBIGUOUS_TRANSCRIPT');
    return result.output_text;
  }
  return text;
}
export function releaseDecision(knowledge,transcript,{ttsComplete,transcriptionComplete,audioBytes}={}){
  if(knowledge?.status!=='ok'||!ttsComplete||!transcriptionComplete||!audioBytes)return {ok:false,reason:'INCOMPLETE_VERIFIED_PIPELINE'};
  return validateGroundedTranscript(knowledge,transcript);
}
