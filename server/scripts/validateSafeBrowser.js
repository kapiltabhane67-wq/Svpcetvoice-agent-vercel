// Diagnostic browser transport injection only; production code has no test backdoor.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const require = createRequire(import.meta.url);
const { chromium } = require('C:/Users/kapil/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser = await chromium.launch({ channel:'chrome', headless:true, args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'] });
const page = await browser.newPage();
const errors = [], results = [];
page.on('pageerror', error => errors.push(error.message));
await page.addInitScript(() => {
  window.audioReleases = 0;
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function(...args) { window.audioReleases++; return start.apply(this,args); };
  class DiagnosticSocket {
    static OPEN=1; static CLOSING=2; readyState=0;
    constructor() { window.diagnosticSocket=this; const timer=setInterval(()=>{if(this.onopen){clearInterval(timer);this.readyState=1;this.onopen();}},20); }
    send(raw) { const value=JSON.parse(raw); if(value.setup){window.testVoice=value.setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName;setTimeout(()=>this.emit({setupComplete:{}}),10);} }
    emit(value) { this.onmessage?.({data:JSON.stringify(value)}); }
    close() {this.readyState=3;}
  }
  window.WebSocket=DiagnosticSocket;
});
await page.route('**/api/session?*',route=>route.fulfill({json:{token:'diagnostic',model:'diagnostic',instructions:'diagnostic',openingLine:'Hello.'}}));
await page.route('**/api/calls/**',route=>route.fulfill({json:{id:'diagnostic-no-persistence'}}));
let fixture=null, latest=null;
await page.route('**/api/knowledge/query',async route=>{
  if(fixture){const captured={...fixture,updatedContext:fixture.updatedContext||{}};latest=captured;if(captured.delay)await new Promise(resolve=>setTimeout(resolve,captured.delay));await route.fulfill({status:captured.status==='service_unavailable'?503:200,json:captured}).catch(()=>{});}
  else {const response=await route.fetch();latest=await response.json();await route.fulfill({response});}
});
async function open() {
  await page.goto('http://127.0.0.1:3199');
  await page.getByRole('button',{name:/Talk to Admissions/}).first().click();
  await page.waitForFunction(()=>window.testVoice==='Zephyr');
}
async function ask(question) {
  latest=null;
  const before=await page.locator('.transcript-line.aanya').count();
  const start=Date.now();
  await page.evaluate(question=>{
    const socket=window.diagnosticSocket;
    socket.emit({serverContent:{inputTranscription:{text:question}}});
    socket.emit({serverContent:{outputTranscription:{text:'UNVERIFIED The fee is 999999.'},modelTurn:{parts:[{inlineData:{data:'AAAAAA=='}}]},turnComplete:true}});
  },question);
  await page.waitForFunction(before=>document.querySelectorAll('.transcript-line.aanya').length>before,before,{timeout:20000});
  const text=await page.locator('.transcript-line.aanya').last().innerText();
  assert.ok(latest);assert.ok(text.includes(`[${latest.status}]`));assert.ok(!text.includes('UNVERIFIED'));
  if(latest.canonicalAnswer && latest.status!=='restricted' && latest.status!=='needs_clarification')assert.ok(text.includes(latest.canonicalAnswer));
  assert.equal(await page.evaluate(()=>window.audioReleases),0);
  results.push({question,status:latest.status,latencyMs:Date.now()-start,canonicalAnswer:latest.canonicalAnswer,context:latest.updatedContext,transport:fixture?'fault-injection':'real Stage-8 API; injected Live events',pass:true});
}
try {
  for(const question of ['B.Tech first year OBC girls fee','ENTC intake','CSE first year eligibility','CSE DTE code','What is the admission deadline?','What is the BTech admission deadline?','DSY TFWS fee','Give PET result candidate names list']){
    await open();await ask(question);
    assert.equal(latest.status,question==='What is the admission deadline?'?'needs_clarification':question==='DSY TFWS fee'?'conflict':question==='Give PET result candidate names list'?'restricted':'ok');
    if(latest.status==='ok')assert.ok(latest.canonicalAnswer?.length);
  }
  await open();await ask('CSE intake');await ask('No, I meant IT');assert.equal(latest.updatedContext.branch,'information_technology');
  await open();await ask('B.Tech fee');await ask('First year');await ask('OBC girls');assert.equal(latest.updatedContext.category,'obc');assert.equal(latest.updatedContext.gender,'female');
  for(const status of ['low_confidence','conflict','not_found','historical_only','restricted','service_unavailable']) {
    fixture={status,canonicalAnswer:status==='restricted'?'PRIVATE MUST NOT DISPLAY':'Diagnostic backend caution: no current value is confirmed.'};
    await open();await ask('What is the fee?');
    assert.ok(!(await page.locator('.transcript-line.aanya').last().innerText()).includes('PRIVATE MUST NOT DISPLAY'));
  }
  fixture={status:'ok',canonicalAnswer:'STALE RESPONSE MUST NOT APPEAR',delay:800};
  await open();
  const pendingRequest=page.waitForRequest('**/api/knowledge/query');
  await page.evaluate(()=>window.diagnosticSocket.emit({serverContent:{inputTranscription:{text:'Old fee question'},turnComplete:true}}));
  await pendingRequest;
  await page.evaluate(()=>window.diagnosticSocket.emit({serverContent:{interrupted:true}}));
  fixture={status:'ok',canonicalAnswer:'Replacement verified response.'};
  await ask('No, I meant IT intake');await page.waitForTimeout(900);
  assert.ok(!(await page.locator('.mrunmay-transcript').innerText()).includes('STALE RESPONSE'));
  results.push({case:'interrupted delayed response',pass:true});
  await page.screenshot({path:'docs/stage-9-safe-browser.png',fullPage:false});
  assert.deepEqual(errors,[]);
} finally {
  console.log((await page.locator('.voice-error').allTextContents()).join('\n'));
  await fs.writeFile('docs/stage-9-safe-browser-validation.json',JSON.stringify({results,errors,liveTransport:'injected; not a real microphone/Live end-to-end test'},null,2));
  await browser.close();
}
console.log(JSON.stringify({passed:results.length,errors,latencies:results.map(r=>r.latencyMs)}));
