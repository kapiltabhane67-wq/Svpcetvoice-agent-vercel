// Minimal thinking keeps the first spoken audio fast; facts come from the
// knowledge tool result, not from the model's own reasoning.
export const LIVE_GENERATION_CONFIG = {
  responseModalities: ['AUDIO'],
  thinkingConfig: {thinkingLevel: 'minimal'},
  speechConfig: {voiceConfig: {prebuiltVoiceConfig: {voiceName: 'Zephyr'}}}
};
export const LIVE_INPUT_CONFIG = {
  automaticActivityDetection: {
    disabled: false,
    // Low start sensitivity makes Gemini slower to declare that the visitor started
    // speaking. prefixPaddingMs only keeps ~200 ms of audio from *before* the detected
    // start (so the first syllable is not clipped); it is NOT a minimum sound length.
    // Short noises and echo are rejected client-side by the input gate (inputGate.js).
    // End-of-turn timing (500 ms of silence) and response latency are unchanged.
    startOfSpeechSensitivity: 'START_SENSITIVITY_LOW',
    prefixPaddingMs: 200,
    endOfSpeechSensitivity: 'END_SENSITIVITY_HIGH',
    silenceDurationMs: 500
  }
};
// A sliding context window lifts Gemini Live's 15-minute audio-session limit;
// session resumption (handled in the voice hook) carries a conversation across
// the ~10-minute connection limit.
export const LIVE_CONTEXT_COMPRESSION = { slidingWindow: {} };
export const LIVE_SESSION_LIMITS = { maxMs: 30 * 60 * 1000, wrapUpMs: 29 * 60 * 1000 };
