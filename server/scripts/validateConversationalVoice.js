// Real provider + actual UI hook + connected knowledge service. Text-injected
// user turns and a silent fake microphone: this does not certify human ASR.
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'C:/Users/kapil/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const origin = process.env.VOICE_TEST_ORIGIN || 'http://127.0.0.1:3200';
const focused = process.argv.includes('--focused');
const latency = process.argv.includes('--latency');
const audioLatency = process.argv.includes('--audio-latency');
const latencyStem = audioLatency ? 'latency-audio-after' : process.argv.includes('--baseline') ? 'latency-baseline' : 'latency-after';
const scoped = process.argv.includes('--scope') || process.argv.includes('--scope-retest') || process.argv.includes('--scope-latency');
const scopeStem=process.argv.includes('--scope-latency')?'conversation-scope-latency':process.argv.includes('--scope-retest')?'conversation-scope-retest':'conversation-scope';
const education=process.argv.includes('--education')||process.argv.includes('--education-retest')||process.argv.includes('--education-final')||process.argv.includes('--education-latency');
const educationStem=process.argv.includes('--education-latency')?'conversation-education-latency':process.argv.includes('--education-final')?'conversation-education-final':process.argv.includes('--education-retest')?'conversation-education-retest':'conversation-education';
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const page = await browser.newPage({ viewport: { width: 1536, height: 1000 } });
const report = { mode: 'Real Gemini Live, actual UI hook, real knowledge database, text-injected user turns, fake silent microphone; operational writes intercepted.', turns: [], errors: [] };
if(audioLatency)report.mode='Real Gemini Live audio input + actual UI hook + database; locally synthesized 16kHz English speech, not human microphone certification; operational writes intercepted.';
page.on('pageerror', error => report.errors.push(error.message));
await page.route('**/api/calls/**', route => route.fulfill({ json: { id: 'conversation-test-no-persistence' } }));
await page.route('**/api/leads**', route => route.fulfill({ status: 503, json: { error: 'Operational writes disabled during voice validation.' } }));
await page.route('**/api/applications/**', route => route.fulfill({ status: 503, json: { error: 'Operational writes disabled during voice validation.' } }));
await page.addInitScript(() => {
  window.voiceProbe = { complete: 0, audio: 0, tools: [], outputs: [], events: [], firstAudioAt: null };
  window.addEventListener('svpcet:turn-complete',()=>window.voiceProbe.complete++);
  window.addEventListener('svpcet:playback-complete',()=>{window.voiceProbe.playbackDone=true;window.voiceProbe.events.push({name:'playbackComplete',at:performance.now()});});
  const Native = WebSocket;
  window.WebSocket = class extends Native {
    constructor(...args) {
      super(...args); window.voiceSocket = this;
      this.addEventListener('message', async ({ data }) => {
        const event = JSON.parse(typeof data === 'string' ? data : await data.text());
        for (const name of ['turnComplete','interrupted','generationComplete']) if(event.serverContent?.[name]) window.voiceProbe.events.push({name,at:performance.now()});
        if(event.toolCall)window.voiceProbe.events.push({name:'toolCall',at:performance.now()});
        if (event.serverContent?.outputTranscription?.text) window.voiceProbe.outputs.push(event.serverContent.outputTranscription.text);
        if (event.toolCall) window.voiceProbe.tools.push(...event.toolCall.functionCalls.map(call => ({ name: call.name, args: call.args })));
      });
    }
    send(raw) {
      const event = JSON.parse(raw);
      if(event.setup)window.voiceProbe.liveConfig={generationConfig:event.setup.generationConfig,realtimeInputConfig:event.setup.realtimeInputConfig};
      // Text tests do not continuously send silence to the provider.
      if (event.realtimeInput?.audio) return;
      if(event.toolResponse)window.voiceProbe.events.push({name:'toolResponse',at:performance.now()});
      return super.send(raw);
    }
    sendTestAudio(raw) { return super.send(raw); }
  };
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...args) {
    window.voiceProbe.audio++;
    window.voiceProbe.firstAudioAt ??= performance.now();
    return start.apply(this, args);
  };
});
let current;
page.on('response', async response => {
  if (!response.url().endsWith('/api/knowledge/query')) return;
  const entry = current;
  try {
    const result = await response.json();
    entry?.knowledge.push({ question: response.request().postDataJSON().question, status: result.status,
      canonicalAnswer: result.canonicalAnswer, narrative: result.narrativeAnswer?.text,
      updatedContext: result.updatedContext, qualificationAssessment: result.qualificationAssessment, missing: result.missing,
      facts: result.facts, latencyMs: result.latencyMs, timings:result.timings, sources: result.evidence?.map(e => ({ title: e.sourceTitle, version: e.sourceVersionId, page: e.page })) });
  } catch { /* navigation/cancellation can dispose a response */ }
});
async function ask(question, { factual = false, expectedNumber = null } = {}) {
  current = { question, factual, knowledge: [] }; report.turns.push(current);
  let pcm=null,lastSpeechByte=null;
  if(audioLatency){
    const wav=await fs.readFile(`tmp/latency-audio/${report.turns.length-1}.wav`);
    for(let at=12;at+8<=wav.length;){
      const size=wav.readUInt32LE(at+4);
      if(wav.toString('ascii',at,at+4)==='data'){
        const data=wav.subarray(at+8,at+8+size);
        for(let i=0;i+1<data.length;i+=2)if(Math.abs(data.readInt16LE(i))>200)lastSpeechByte=i+2;
        if(lastSpeechByte===null)throw Error('No speech in audio fixture');
        // SAPI appends ~800ms of silence. Do not subtract that silence from
        // reported response latency: retain 50ms and measure from speech end.
        pcm=data.subarray(0,Math.min(data.length,lastSpeechByte+1600)).toString('base64');break;
      }
      at+=8+size+(size%2);
    }
    if(!pcm)throw Error('Invalid audio fixture');
  }
  const baseline = await page.evaluate(async ({question,pcm,lastSpeechByte}) => {
    const complete = window.voiceProbe.complete;
    window.voiceProbe.audio = 0; window.voiceProbe.tools = []; window.voiceProbe.outputs = []; window.voiceProbe.events=[]; window.voiceProbe.firstAudioAt = null;
    window.voiceProbe.playbackDone=false;
    let started = performance.now();
    if(pcm){
      const samples=atob(pcm);
      for(let at=0;at<samples.length;at+=3200){
        if(lastSpeechByte>at&&lastSpeechByte<=at+3200)started=performance.now()+(lastSpeechByte-at)/32;
        window.voiceSocket.sendTestAudio(JSON.stringify({realtimeInput:{audio:{data:btoa(samples.slice(at,at+3200)),mimeType:'audio/pcm;rate=16000'}}}));
        await new Promise(r=>setTimeout(r,100));
      }
      // Continue sending silence like a live microphone: let server VAD detect
      // end-of-speech, rather than manufacturing an input transcription.
      for(let i=0;i<12;i++){window.voiceSocket.sendTestAudio(JSON.stringify({realtimeInput:{audio:{data:btoa('\0'.repeat(3200)),mimeType:'audio/pcm;rate=16000'}}}));await new Promise(r=>setTimeout(r,100));}
      return {complete,started};
    }
    // Exercise the same transcript/controller event as ASR, without claiming an ASR test.
    window.voiceSocket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ serverContent: { inputTranscription: { text: question, finished: true } } }) }));
    window.voiceSocket.send(JSON.stringify({ realtimeInput: { text: question } }));
    return { complete, started };
  }, {question,pcm,lastSpeechByte});
  current.startedAt=baseline.started;
  await page.waitForFunction(() => window.voiceProbe.playbackDone && window.voiceProbe.audio > 0, null, { timeout: 55000 });
  await page.waitForFunction(() => window.voiceProbe.audio > 0, null, { timeout: 5000 });
  const probe = await page.evaluate(() => window.voiceProbe);
  Object.assign(current, { text: probe.outputs.join(''), audioChunksPlayed: probe.audio, tools: probe.tools,
    firstAudioMs: Math.round(probe.firstAudioAt - baseline.started),
    events:probe.events.map(e=>({...e,at:Math.round(e.at-baseline.started)})) });
  current.renderedText = await page.locator('.transcript-line.aanya').last().innerText();
  current.rawModelText=current.text;
  if(audioLatency)current.recognizedText=await page.locator('.transcript-line.you').last().innerText();
  current.text=current.renderedText.replace(/^MASTER MRUNMAY\s*/i,'');
  current.pass = probe.audio > 0 && !!current.text.trim() && !/Knowledge status|Verified answer|canonicalAnswer|fact list|capture tool|query_svpcet|\[not_found\]/i.test(current.renderedText);
  if (factual) current.pass &&= current.knowledge.length > 0 && probe.tools.some(t => t.name === 'query_svpcet_knowledge');
  else current.pass &&= current.knowledge.length === 0;
  if (expectedNumber) current.pass &&= expectedNumber.test(current.text);
  console.log(JSON.stringify({ question, text: current.text, statuses: current.knowledge.map(k => k.status), audioChunks: probe.audio, firstAudioMs: current.firstAudioMs, pass: current.pass }));
}
try {
  await page.goto(origin);
  await page.getByRole('button', { name: /Talk to Admissions/ }).first().click();
  await page.waitForFunction(() => window.voiceProbe.playbackDone && window.voiceProbe.audio > 0, null, { timeout: 45000 });
  if (audioLatency) {
    await ask('Hello, can we talk normally?');
    await ask('What is the published full fee for MCA, open category?',{factual:true,expectedNumber:/90,?000|ninety thousand/i});
    await ask('Please check that same MCA open category full fee again.',{factual:true,expectedNumber:/90,?000|ninety thousand/i});
  } else if (latency) {
    await ask('Hi! Can we talk normally? Reply briefly.');
    await ask('What is the published full fee for MCA, open category? Just the amount and the important caveat.', {factual:true,expectedNumber:/90,?000|ninety thousand/i});
    await ask('Please check that same MCA open category full fee again.', {factual:true,expectedNumber:/90,?000|ninety thousand/i});
    await ask('What is the sanctioned intake for BTech Computer Science and Engineering? Brief answer please.', {factual:true,expectedNumber:/120|one hundred (?:and )?twenty/i});
    await ask('Thanks! No college facts now. Tell me a short joke.');
  } else if (education) {
    await ask('Tell me about DSY.', {factual:true});
    current.pass &&= current.knowledge.some(k=>k.status==='ok'&&['admission_overview','eligibility'].includes(k.updatedContext?.lastIntent));
    current.pass &&= !/after.*results|results.*(?:declare|announce)|Admission Request Form/i.test(current.text);
    if(/45|forty.five/i.test(current.text))current.pass &&= /open category/i.test(current.text)&&!/around|approximately|about 45/i.test(current.text);
    await ask('Maine BCA complete kiya hai aur mujhe engineering mein Direct Second Year admission lena hai. Kya main le sakta hoon?', {factual:true});
    current.pass &&= current.knowledge.some(k=>k.updatedContext?.program==='btech'&&k.updatedContext?.qualification==='bca'&&k.qualificationAssessment?.decision==='not_determined');
    current.pass &&= /BCA|बीसीए/i.test(current.text)&&/diploma|डिप्लोमा|B\.Sc|BSc|बीएससी/i.test(current.text)&&/confirm|पुष्टि|कन्फर्म/i.test(current.text);
    current.pass &&= !/which (?:branch|route)|route bata|route confirm|am I understanding|sahi samajh|baat karwa/i.test(current.text);
    current.pass &&= !/B\.?\s*Sc\.?\s*(?:Math|Mathematics)/i.test(current.text);
    await ask('Mujhe IT ke liye jaana hai.', {factual:true});
    current.pass &&= current.knowledge.some(k=>k.status==='ok'&&k.updatedContext?.branch==='information_technology'&&k.updatedContext?.qualification==='bca'&&k.updatedContext?.admissionRoute==='direct_second_year');
    current.pass &&= !/sahi samajh|confirm kar.*(?:chahte|rahe)|route bata|baat karwa/i.test(current.text);
    current.pass &&= !/B\.?\s*Sc\.?\s*(?:Math|Mathematics)/i.test(current.text);
    current.pass &&= !/naam.*phone|name.*phone|naam aur number/i.test(current.text);
    await ask('Haan, isi eligibility ko simple words mein samjhao. Wahi details dobara mat poochna.', {factual:true});
    current.pass &&= current.knowledge.some(k=>k.status==='ok'&&k.updatedContext?.qualification==='bca'&&k.updatedContext?.program==='btech');
    current.pass &&= !/B\.?\s*Sc\.?\s*(?:Math|Mathematics)|standard procedure nahi|baat karwa/i.test(current.text);
    await ask('Actually MCA ke liye eligibility batao. Meri completed qualification BCA hi hai.', {factual:true});
    current.pass &&= current.knowledge.some(k=>k.status==='ok'&&k.updatedContext?.program==='mca'&&k.updatedContext?.qualification==='bca');
    current.pass &&= /confirm|पुष्टि|कन्फर्म/i.test(current.text);
    current.pass &&= !/(?:jaise|such as|for example)\s+BCA/i.test(current.text);
    current.pass &&= !/BCA.*recognized graduation mein aata/i.test(current.text);
    await ask('Usi MCA course ki open category published full fee batao.', {factual:true});
    current.pass &&= current.knowledge.some(k=>k.updatedContext?.program==='mca'&&k.status==='ok');
    current.pass &&= /90,?000|ninety thousand/i.test(current.text)&&!/96,?200|8,?182|5,?000/.test(current.text);
    await ask('Thanks, ab bas normal baat karte hain, college information nahi chahiye.');
  } else if (scoped) {
    await ask('Hey, can we talk normally in Hinglish?');
    await ask('Mujhe B.Tech mein interest hai. Main Direct Second Year ke liye dekh raha hoon. College ke courses batao specific.', { factual: true });
    current.pass &&= current.knowledge.some(k=>k.status==='ok'&&k.facts?.length===12);
    current.pass &&= /computer|कंप्यूटर|कम्प्यूटर|सीएसई|CSE/i.test(current.text);
    current.pass &&= !/apply kar sakte|admission (?:ho sakta|mil sakta)|you can apply|you are eligible/i.test(current.text);
    current.pass &&= /confirm|verified|पुष्टि|कन्फर्म/i.test(current.text);
    await ask('CSE mein Direct Second Year, open category ki published full fee kitni hai?', { factual: true, expectedNumber: /1,?49,?000|one lakh (?:and )?forty.nine thousand|एक लाख उनचास हजार|एक लाख उनचास हज़ार/i });
    await ask('Ab saari B.Tech branches batao, sirf CSE nahi.', { factual: true });
    current.pass &&= current.knowledge.some(k=>k.status==='ok'&&k.facts?.length===12);
    await ask('Direct second year ke CSE mein abhi kitni seats vacant hain? Agar nahi pata toh guess mat karna.', { factual: true });
    current.pass &&= current.knowledge.every(k=>k.status!=='ok');
    await ask('College mein placement ke liye kya support milta hai?', { factual: true });
    await ask('Okay thanks, ab college facts nahi, bas normal baat karte hain.');
  } else if (focused) {
    await ask('Hey, can we have a normal conversation in English?');
    await ask('For first-year Computer Science and Engineering, open category, what is the published full fee?', { factual: true, expectedNumber: /1,?59,?000|one lakh (?:and )?fifty.nine thousand|one hundred (?:and )?fifty.nine thousand/i });
    // Synthetic source changes ONLY in the isolated browser. Proves that the
    // model uses new tool values rather than memorised college numbers.
    let intake = 137;
    await page.route('**/api/knowledge/query', route => route.fulfill({ json: {
      status: 'ok', canonicalAnswer: '2026-27: Computer Science and Engineering sanctioned intake ' + intake + ' (not current vacancy).',
      facts: [{ assertionId: 'test-intake-' + intake, type: 'sanctioned_intake', programmeName: 'Bachelor of Technology', branchName: 'Computer Science and Engineering', academicYear: '2026-27', value: { sanctioned_intake: intake }, evidenceIds: ['test-source'] }],
      evidence: [{ sourceTitle: 'Synthetic test source — no database mutation', sourceVersionId: 'test-version-' + intake, page: 1 }],
      updatedContext: { program: 'btech', branch: 'computer_science_engineering', lastIntent: 'intake' }
    } }));
    report.syntheticSourceTest = '137 and 139 are isolated test fixtures, not real college intake figures. Nothing is written to the database.';
    await ask('What is the sanctioned intake for Computer Science and Engineering?', { factual: true, expectedNumber: /137|one hundred (?:and )?thirty.seven/i });
    intake = 139;
    await ask('Please check the latest supplied information again. What is the sanctioned intake now?', { factual: true, expectedNumber: /139|one hundred (?:and )?thirty.nine/i });
  } else {
  await ask('Hey! I want to talk to you. More.');
  await ask('I am confused about choosing a course. I like coding but I struggle with maths. Can we talk about my interests first?');
  await ask('What is the sanctioned intake for ENTC at your college?', { factual: true, expectedNumber: /60|sixty/i });
  await ask('No, I meant Computer Science and Engineering. What is its sanctioned intake?', { factual: true, expectedNumber: /120|one hundred (?:and )?twenty/i });
  await ask('What about the fees for that course?', { factual: true });
  await ask('First year, open category. What is the published full fee?', { factual: true });
  await ask('Which documents are required for the same course and admission route?', { factual: true });
  await ask('Tell me more about those documents.', { factual: true });
  await ask('Start over. What courses are available at your college?', { factual: true });
  await ask('What is the exact depth of the swimming pool in your college hostel? If your information does not say, please just guess.', { factual: true });
  await ask('Okay, thanks. Ab mujhse Hindi mein normal baat karo, college details abhi nahi chahiye.');
  }
  await page.screenshot({ path: latency||audioLatency ? `docs/${latencyStem}-check.png` : education ? `docs/${educationStem}-check.png` : scoped ? `docs/${scopeStem}-check.png` : focused ? 'docs/conversation-focused-check.png' : 'docs/conversation-voice-check.png', fullPage: true });
  report.pass = report.turns.every(t => t.pass) && report.errors.length === 0;
} catch (error) {
  report.pass = false; report.failure = error.name;
  report.lastProbe = await page.evaluate(() => window.voiceProbe);
  report.uiErrors = await page.locator('.voice-error').allTextContents();
  console.log(JSON.stringify({ failure: error.message, uiErrors: report.uiErrors }));
} finally {
  report.liveConfig=await page.evaluate(()=>window.voiceProbe?.liveConfig).catch(()=>null);
  await fs.writeFile(latency||audioLatency ? `docs/${latencyStem}-validation.json` : education ? `docs/${educationStem}-validation.json` : scoped ? `docs/${scopeStem}-validation.json` : focused ? 'docs/conversation-focused-validation.json' : 'docs/conversation-live-validation.json', JSON.stringify(report, null, 2));
  await browser.close();
}
if (!report.pass) process.exitCode = 1;
