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
    // Low start sensitivity keeps short noises and speaker echo from counting as
    // the visitor starting to speak; 500 ms of silence ends a turn.
    startOfSpeechSensitivity: 'START_SENSITIVITY_LOW',
    endOfSpeechSensitivity: 'END_SENSITIVITY_HIGH',
    silenceDurationMs: 500
  }
};
// A sliding context window lifts Gemini Live's 15-minute audio-session limit;
// session resumption (handled in the voice hook) carries a conversation across
// the ~10-minute connection limit.
export const LIVE_CONTEXT_COMPRESSION = { slidingWindow: {} };
export const LIVE_SESSION_LIMITS = { maxMs: 30 * 60 * 1000, wrapUpMs: 29 * 60 * 1000 };
