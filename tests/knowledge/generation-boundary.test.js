import test from 'node:test';
import assert from 'node:assert/strict';
import {boundaryUnchanged,mayReleaseDiagnostic} from '../../server/scripts/diagnosticBoundary.js';
const boundary={transcript:'Intake 60.',audioChunks:3,pcmSha256:'same-content',validation:{ok:true}};
const safe={boundary,final:{...boundary},sessionId:'fresh-session',activeSessionId:'fresh-session',liveOk:true,pcmOk:true,turnComplete:true};
test('generation boundary requires identical transcript and PCM, not just chunk counts',()=>{
  assert.equal(boundaryUnchanged(boundary,safe.final),true);
  for(const patch of [{transcript:'Intake 60. Extra fact.'},{audioChunks:4},{pcmSha256:'changed-same-chunk-count'}]){
    assert.equal(mayReleaseDiagnostic({...safe,final:{...safe.final,...patch}}),false);
  }
});
test('diagnostic release is fail-closed for interruption, cancellation, stale session and missing evidence',()=>{
  assert.equal(mayReleaseDiagnostic(safe),true);
  for(const patch of [{boundary:null},{activeSessionId:'new-session'},{interrupted:true},{cancelled:true},
    {failure:true},{turnComplete:false},{preToolAudio:1},{liveOk:false},{pcmOk:false},
    {boundary:{...boundary,validation:{ok:false}}}])assert.equal(mayReleaseDiagnostic({...safe,...patch}),false);
});
test('independent ASR cannot override a prefix-only Live transcript',()=>{
  assert.equal(mayReleaseDiagnostic({...safe,liveOk:false,pcmOk:true}),false);
});
