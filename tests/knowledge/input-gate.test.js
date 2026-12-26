import test from 'node:test';
import assert from 'node:assert/strict';
import {createInputGate} from '../../client/src/voice/inputGate.js';
import {LIVE_INPUT_CONFIG} from '../../client/src/voice/liveConfig.js';

const RATE = 16000, CHUNK = RATE / 10; // 100 ms chunks, as the microphone worklet sends
const tone = (amp, n = CHUNK) => Float32Array.from({length: n}, (_, i) => amp * Math.sin(i * 0.3));
const silence = () => new Float32Array(CHUNK);
const sentReal = (out) => out.some(c => c.some(v => v !== 0));

test('agent silent: audio passes through untouched (no added latency)', () => {
  const gate = createInputGate(); const chunk = tone(0.05);
  const out = gate.process(chunk, {sampleRate: RATE, mode: 'idle'});
  assert.equal(out.length, 1); assert.equal(out[0], chunk);
});
test('short noise while the agent speaks is withheld', () => {
  const gate = createInputGate(); const o = {sampleRate: RATE, mode: 'playing', outputLevel: 0.05};
  gate.process(silence(), o);
  assert.equal(sentReal(gate.process(tone(0.4, 1600), o)), false); // 100 ms click
  assert.equal(sentReal(gate.process(silence(), o)), false);
  assert.equal(gate.isOpen(), false);
});
test('echo (quiet relative to output) never opens the gate', () => {
  const gate = createInputGate(); const o = {sampleRate: RATE, mode: 'playing', outputLevel: 0.2};
  for (let i = 0; i < 30; i++) assert.equal(sentReal(gate.process(tone(0.08), o)), false); // rms ~0.07 < 0.5*0.2
  assert.equal(gate.isOpen(), false);
});
test('sustained loud speech interrupts and the start of the words is kept', () => {
  const gate = createInputGate(); const o = {sampleRate: RATE, mode: 'playing', outputLevel: 0.05};
  gate.process(silence(), o);
  const first = gate.process(tone(0.3), o), second = gate.process(tone(0.3), o), third = gate.process(tone(0.3), o);
  assert.equal(sentReal(first) && sentReal(second), false);
  assert.equal(gate.isOpen(), true);
  assert.ok(third.length === 2 && third[0].length > CHUNK, 'pre-roll is replayed ahead of the live chunk');
});
test('gate closes after speech stops and re-arms when the agent is silent', () => {
  const gate = createInputGate(); const o = {sampleRate: RATE, mode: 'playing', outputLevel: 0.05};
  for (let i = 0; i < 4; i++) gate.process(tone(0.3), o);
  for (let i = 0; i < 9; i++) gate.process(silence(), o);
  assert.equal(gate.isOpen(), false);
  gate.process(tone(0.3), {sampleRate: RATE, mode: 'idle'});
  assert.equal(gate.isOpen(), false);
});
const impulse = (amp, n = CHUNK) => Float32Array.from({length: n}, (_, i) => (i % 400 < 3 ? amp : 0)); // sparse spikes: slams, taps
test('loud impulsive noise (high crest factor) never opens the gate, even if long', () => {
  const gate = createInputGate(); const o = {sampleRate: RATE, mode: 'playing', outputLevel: 0.05};
  for (let i = 0; i < 20; i++) assert.equal(sentReal(gate.process(impulse(0.9), o)), false);
  assert.equal(gate.isOpen(), false);
});
test('echo between words is still rejected because the output level is peak-held', () => {
  const gate = createInputGate(); const play = {sampleRate: RATE, mode: 'playing', outputLevel: 0.2};
  gate.process(silence(), play);
  const gap = {sampleRate: RATE, mode: 'playing', outputLevel: 0.001}; // probe landed in a gap
  for (let i = 0; i < 4; i++) assert.equal(sentReal(gate.process(tone(0.08), gap)), false); // echo rms ~0.07
  assert.equal(gate.isOpen(), false);
});
test('learned room noise raises the bar; real speech above it still interrupts', () => {
  const gate = createInputGate();
  for (let i = 0; i < 20; i++) gate.process(tone(0.02), {sampleRate: RATE, mode: 'idle'}); // rms ~0.014 hum
  const o = {sampleRate: RATE, mode: 'playing', outputLevel: 0};
  for (let i = 0; i < 10; i++) assert.equal(sentReal(gate.process(tone(0.04), o)), false); // rms ~0.028 < 3x hum
  gate.process(tone(0.3), o); gate.process(tone(0.3), o); gate.process(tone(0.3), o);
  assert.equal(gate.isOpen(), true);
});
test('speech that starts in the echo tail is replayed when the gate hands over to idle', () => {
  const gate = createInputGate(); const tail = {sampleRate: RATE, mode: 'tail', outputLevel: 0};
  gate.process(silence(), tail);
  assert.equal(sentReal(gate.process(tone(0.3), tail)), false); // 100 ms < 160 ms: still withheld
  const out = gate.process(tone(0.3), {sampleRate: RATE, mode: 'idle'});
  assert.ok(out.length === 2 && sentReal([out[0]]), 'withheld speech is sent ahead of the live chunk');
});
test('live config rejects short sounds server-side without changing end-of-turn timing', () => {
  const a = LIVE_INPUT_CONFIG.automaticActivityDetection;
  assert.equal(a.silenceDurationMs, 500); assert.equal(a.endOfSpeechSensitivity, 'END_SENSITIVITY_HIGH');
  assert.equal(a.startOfSpeechSensitivity, 'START_SENSITIVITY_LOW'); assert.ok(a.prefixPaddingMs >= 150);
});
