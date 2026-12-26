// Client-side guard against short noises and speaker echo interrupting the agent.
//
// Gemini's server-side voice detection hears everything the microphone sends. While
// the agent is talking, its own voice leaks back in (speaker echo) and clicks, coughs
// or door slams look like the visitor starting to speak, so Gemini cuts the reply off.
//
// This gate only acts while the agent is speaking (plus a short echo tail). When the
// agent is silent every microphone chunk is passed through untouched, so the visitor's
// turn, end-of-speech detection and response latency are exactly as before. While the
// agent is speaking, audio is withheld (digital silence is sent so the stream stays
// continuous) until the sound is loud enough relative to the agent's own output to
// not be echo AND lasts long enough to not be a short noise. Once it opens, the last
// PREROLL_MS of real audio is sent first, so the start of the visitor's words is kept.
export const INPUT_GATE = {
  FRAME_MS: 20,
  MIN_RMS: 0.012,        // absolute floor: quieter than this is never speech
  ECHO_RATIO: 0.35,      // mic must exceed this fraction of the agent's recent output level
  OPEN_MS_PLAYING: 260,  // sustained speech needed to interrupt while the agent is talking
  OPEN_MS_TAIL: 120,     // shorter requirement just after playback ends (echo is dying out)
  HOLD_MS: 700,          // stay open this long after the last speech frame
  PREROLL_MS: 300,       // real audio replayed to the server when the gate opens
  OUTPUT_HOLD_MS: 300,   // echo lags playback and the level probe is a snapshot: peak-hold the output level
  OUTPUT_HALF_LIFE_MS: 250, // ...then let it fade slowly (it used to fade in 200 ms, between words)
  MAX_CREST: 8,          // peak/RMS of a frame: speech is ~2-4, clicks, taps and door slams are far higher
  NOISE_MULT: 3,         // speech must stand this far above the learned room-noise floor
  NOISE_CAP: 0.03,       // the noise floor can never rise high enough to block normal speech
  NOISE_RISE: 0.02,      // per-chunk rise rate of the noise floor (slow, so speech does not raise it)
  NOISE_FALL: 0.3        // per-chunk fall rate (fast, so quiet rooms are recognised quickly)
};

// Returns the RMS level and the crest factor (peak / RMS) of one frame.
function frameStats(samples, start, end) {
  let sum = 0, peak = 0;
  for (let index = start; index < end; index += 1) {
    const value = samples[index];
    sum += value * value;
    const magnitude = value < 0 ? -value : value;
    if (magnitude > peak) peak = magnitude;
  }
  const level = Math.sqrt(sum / Math.max(1, end - start));
  return { level, crest: level > 0 ? peak / level : 0 };
}

export function createInputGate(options = {}) {
  const cfg = { ...INPUT_GATE, ...options };
  let open = false;
  let voicedMs = 0;
  let sinceVoicedMs = 0;
  let heldOutput = 0;
  let sinceOutputPeakMs = 0;
  let noiseFloor = null;
  let preroll = [];
  let prerollMs = 0;

  const reset = () => { open = false; voicedMs = 0; sinceVoicedMs = 0; preroll = []; prerollMs = 0; };

  function concat(parts) {
    const total = parts.reduce((sum, part) => sum + part.length, 0);
    const joined = new Float32Array(total);
    let cursor = 0;
    parts.forEach((part) => { joined.set(part, cursor); cursor += part.length; });
    return joined;
  }

  // mode: 'idle' (agent silent), 'tail' (just stopped speaking) or 'playing'.
  // outputLevel: current RMS of the audio being played to the speakers (0..1).
  // Returns the Float32Array chunks that should be sent to the server, in order.
  function process(samples, { sampleRate, mode = 'idle', outputLevel = 0 }) {
    if (!samples?.length) return [];
    const chunkMs = (samples.length / sampleRate) * 1000;
    if (mode === 'idle') {
      // Learn the room-noise floor while the agent is silent; the audio itself is untouched.
      const { level } = frameStats(samples, 0, samples.length);
      if (noiseFloor === null) noiseFloor = Math.min(cfg.NOISE_CAP, level);
      else {
        const rate = level < noiseFloor ? cfg.NOISE_FALL : cfg.NOISE_RISE;
        noiseFloor = Math.min(cfg.NOISE_CAP, noiseFloor + (level - noiseFloor) * rate);
      }
      // Speech that began during the echo tail has not opened the gate yet: replay it so
      // the first words are not lost when the gate hands over to pass-through.
      const pending = voicedMs > 0 && preroll.length ? preroll : null;
      reset(); heldOutput = 0; sinceOutputPeakMs = 0;
      return pending ? [concat(pending), samples] : [samples];
    }

    // Peak-hold the output level: the probe reads one short window per chunk and can land
    // in a gap between words while the echo of the previous word is still arriving.
    if (outputLevel >= heldOutput) { heldOutput = outputLevel; sinceOutputPeakMs = 0; }
    else {
      sinceOutputPeakMs += chunkMs;
      if (sinceOutputPeakMs > cfg.OUTPUT_HOLD_MS) heldOutput *= Math.pow(0.5, chunkMs / cfg.OUTPUT_HALF_LIFE_MS);
    }
    const threshold = Math.max(cfg.MIN_RMS, (noiseFloor || 0) * cfg.NOISE_MULT, heldOutput * cfg.ECHO_RATIO);
    const frameLength = Math.max(1, Math.round(sampleRate * cfg.FRAME_MS / 1000));
    const openMs = mode === 'playing' ? cfg.OPEN_MS_PLAYING : cfg.OPEN_MS_TAIL;

    for (let start = 0; start < samples.length; start += frameLength) {
      const end = Math.min(samples.length, start + frameLength);
      const frameMs = ((end - start) / sampleRate) * 1000;
      const { level, crest } = frameStats(samples, start, end);
      if (level > threshold && crest <= cfg.MAX_CREST) {
        voicedMs += frameMs;
        sinceVoicedMs = 0;
      } else {
        voicedMs = Math.max(0, voicedMs - 2 * frameMs); // brief dips inside speech are tolerated
        sinceVoicedMs += frameMs;
      }
      if (!open && voicedMs >= openMs) open = true;
    }
    if (open && sinceVoicedMs > cfg.HOLD_MS) { open = false; voicedMs = 0; }

    if (open) {
      const out = preroll.length ? [concat(preroll), samples] : [samples];
      preroll = []; prerollMs = 0;
      return out;
    }
    preroll.push(samples);
    prerollMs += chunkMs;
    while (preroll.length > 1 && prerollMs - (preroll[0].length / sampleRate) * 1000 >= cfg.PREROLL_MS) {
      prerollMs -= (preroll[0].length / sampleRate) * 1000;
      preroll.shift();
    }
    return [new Float32Array(samples.length)]; // keep the stream continuous with silence
  }

  return { process, reset, isOpen: () => open };
}
