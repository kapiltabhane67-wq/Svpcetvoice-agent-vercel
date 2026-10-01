import test from 'node:test';
import assert from 'node:assert/strict';
import {createPlaybackCompletion} from '../../client/src/voice/playbackCompletion.js';

test('listening waits for generated output and actual playback drain, not provider turnComplete',()=>{
  let completed=0;const p=createPlaybackCompletion({onComplete:()=>completed++});
  p.audio();assert.equal(p.drained(0),false); // Temporary gap while generating.
  p.audio();assert.equal(p.generated(2),false);
  assert.equal(p.drained(1),false);assert.equal(p.drained(0),true);
  p.generated(0);p.drained(0);assert.equal(completed,1);
});
test('blocked audio, interrupted playback and stale ended events do not signal a reply',()=>{
  let completed=0;const p=createPlaybackCompletion({onComplete:()=>completed++});
  p.generated(0);assert.equal(completed,0);
  p.audio();p.generated(1);p.reset();p.drained(0);assert.equal(completed,0);
  p.audio();p.generated(0);assert.equal(completed,1);
});
