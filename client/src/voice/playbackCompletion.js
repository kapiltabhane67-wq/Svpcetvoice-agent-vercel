// UI completion is local playback completion, not the provider's estimated
// playback clock. This does not unlock facts or complete a knowledge turn.
export function createPlaybackCompletion({onComplete}) {
  let generated=false,heard=false,notified=false;
  function check(pending) {
    if(!generated||!heard||notified||pending>0)return false;
    notified=true;onComplete();return true;
  }
  return {
    reset(){generated=false;heard=false;notified=false;},
    audio(){generated=false;heard=true;notified=false;},
    generated(pending){generated=true;return check(pending);},
    drained:check
  };
}
