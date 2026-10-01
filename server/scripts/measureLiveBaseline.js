// A tiny provider-only baseline: no React, microphone, knowledge lookup or tools.
// Reports timings/transcript only; never logs the session token or socket URL.
const response = await fetch((process.env.VOICE_TEST_ORIGIN || 'http://127.0.0.1:3200') + '/api/session');
const session = await response.json();
if (!response.ok || !session.token) throw new Error('Could not create baseline session.');
const socket = new WebSocket('wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=' + encodeURIComponent(session.token));
const report = { model: session.model, mode: 'Provider-only baseline; text input, no tools or database.', transcript: '', audioChunks: 0 };
let sent;
await new Promise(resolve => {
  const timer = setTimeout(() => finish('timeout'), 60000);
  function finish(error) { if (error) report.error = error; clearTimeout(timer); socket.close(); resolve(); }
  socket.onerror = () => finish('websocket_error');
  socket.onopen = () => socket.send(JSON.stringify({ setup: {
    model: 'models/' + session.model,
    generationConfig: { responseModalities: ['AUDIO'], thinkingConfig: { thinkingLevel: 'minimal' }, speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Zephyr' } } } },
    systemInstruction: { parts: [{ text: 'Reply naturally and briefly in English.' }] }, outputAudioTranscription: {}
  } }));
  socket.onmessage = async ({ data }) => {
    const event = JSON.parse(typeof data === 'string' ? data : await data.text());
    if (event.error) return finish('provider_error');
    if (event.setupComplete) { sent = performance.now(); socket.send(JSON.stringify({ realtimeInput: { text: 'Hello, can we talk?' } })); }
    for (const part of event.serverContent?.modelTurn?.parts || []) if (part.inlineData) {
      report.firstAudioMs ??= Math.round(performance.now() - sent); report.audioChunks++;
    }
    report.transcript += event.serverContent?.outputTranscription?.text || '';
    if (event.serverContent?.turnComplete) { report.totalMs = Math.round(performance.now() - sent); finish(); }
  };
});
console.log(JSON.stringify(report));
if (report.error) process.exitCode = 1;
