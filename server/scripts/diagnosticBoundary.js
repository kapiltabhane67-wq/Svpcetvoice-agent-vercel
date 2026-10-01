// Diagnostic-only boundary invariant. No early speaker playback is authorized.
export function boundaryUnchanged(boundary,final) {
  return !!boundary&&boundary.transcript===final.transcript&&
    boundary.audioChunks===final.audioChunks&&boundary.pcmSha256===final.pcmSha256;
}
export function mayReleaseDiagnostic({boundary,final,sessionId,activeSessionId,
  liveOk,pcmOk,interrupted=false,cancelled=false,failure=false,turnComplete=false,preToolAudio=0}) {
  return !!(sessionId&&sessionId===activeSessionId&&turnComplete&&!failure&&!interrupted&&!cancelled&&
    preToolAudio===0&&liveOk&&pcmOk&&boundary?.validation?.ok&&boundaryUnchanged(boundary,final));
}
