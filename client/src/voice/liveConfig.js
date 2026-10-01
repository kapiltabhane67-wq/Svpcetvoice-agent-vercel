// Keep low thinking for multilingual condition fidelity. The minimal setting
// was faster but shortened an eligibility condition incorrectly in live tests.
// Latency reductions come from fresh-revision evidence reuse and transport.
export const LIVE_GENERATION_CONFIG = {
  responseModalities: ['AUDIO'],
  thinkingConfig: {thinkingLevel: 'low'},
  speechConfig: {voiceConfig: {prebuiltVoiceConfig: {voiceName: 'Zephyr'}}}
};
export const LIVE_INPUT_CONFIG = {
  automaticActivityDetection: {
    disabled: false,
    endOfSpeechSensitivity: 'END_SENSITIVITY_HIGH',
    silenceDurationMs: 500
  }
};
