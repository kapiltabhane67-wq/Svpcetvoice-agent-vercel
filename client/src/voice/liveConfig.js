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
    endOfSpeechSensitivity: 'END_SENSITIVITY_HIGH',
    silenceDurationMs: 350
  }
};
