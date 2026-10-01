// Browser + real Stage-8 API; injected Live events, no paid speech experiment.
import {createRequire} from 'node:module';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('C:/Users/kapil/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
const page=await browser.newPage();const report={mode:'Real Chrome/built app/Stage-8; injected Live transport, not human microphone evaluation',results:[],pageErrors:[]};
page.on('pageerror',e=>report.pageErrors.push(e.message));
await page.addInitScript(()=>{
 window.releases=0;window.socketNumber=0;
 const start=AudioBufferSourceNode.prototype.start;AudioBufferSourceNode.prototype.start=function(...a){window.releases++;return start.apply(this,a);};
 class Socket{static OPEN=1;static CLOSING=2;readyState=0;
  constructor(){window.diagSocket=this;window.socketNumber++;const t=setInterval(()=>{if(this.onopen){clearInterval(t);this.readyState=1;this.onopen();}},10);}
  send(raw){const v=JSON.parse(raw);if(v.setup){window.voice=v.setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName;queueMicrotask(()=>this.emit({setupComplete:{}}));}}
  emit(v){this.onmessage?.({data:JSON.stringify(v)});}close(){this.readyState=3;}}
 window.WebSocket=Socket;
});
await page.route('**/api/session?*',r=>r.fulfill({json:{token:'diagnostic',model:'diagnostic',instructions:'diagnostic',openingLine:'Hello.'}}));
await page.route('**/api/calls/**',r=>r.fulfill({json:{id:'narrative-test-no-persistence'}}));
let question='',latest=null;
await page.route('**/api/knowledge/query',async route=>{const targeted=route.request().postDataJSON().question===question;const r=await route.fetch();if(targeted)latest=await r.json();await route.fulfill({response:r});});
try{
 await page.goto('http://127.0.0.1:3199');
 assert.ok((await page.locator('body').innerText()).length>200);assert.equal(await page.locator('vite-error-overlay').count(),0);
 for(const q of ['Explain PET pattern','Explain Ph.D. coursework','What happens in a progress seminar?','What hostel facilities are available?','Explain PET pattern and tell me the exact number of questions.']){
  const wrap=page.getByRole('button',{name:/Wrap it up/});if(await wrap.isVisible())await wrap.click();
  const previous=await page.evaluate(()=>window.socketNumber);await page.getByRole('button',{name:/Talk to Admissions/}).first().click();
  await page.waitForFunction(n=>window.socketNumber>n&&window.voice==='Zephyr',previous);
  await page.evaluate(()=>{window.releases=0;window.diagSocket.emit({serverContent:{modelTurn:{parts:[{inlineData:{data:'AAAAAA=='}}]}}});});
  await page.waitForFunction(()=>window.releases>0);await page.evaluate(()=>{window.releases=0;});
  question=q;latest=null;const count=await page.locator('.transcript-line.aanya').count();
  await page.evaluate(q=>{window.diagSocket.emit({serverContent:{inputTranscription:{text:q,finished:true}}});window.diagSocket.emit({serverContent:{outputTranscription:{text:'UNSUPPORTED MODEL FACT 999999'},modelTurn:{parts:[{inlineData:{data:'AAAAAA=='}}]},turnComplete:true}});},q);
  await page.waitForFunction(n=>document.querySelectorAll('.transcript-line.aanya').length>n,count,{timeout:25000});
  const rendered=await page.locator('.transcript-line.aanya').last().innerText();
  assert.equal(latest?.status,'ok');assert.ok(latest.narrativeAnswer?.segments.length);
  for(const s of latest.narrativeAnswer.segments)assert.ok(rendered.includes(s.text));
  if(latest.canonicalAnswer)assert.ok(rendered.includes(latest.canonicalAnswer));
  assert.doesNotMatch(rendered,/UNSUPPORTED|no approved answer text/);assert.equal(await page.evaluate(()=>window.releases),0);
  report.results.push({question:q,pass:true,status:latest.status,rendered,canonicalAnswer:latest.canonicalAnswer,narrative:latest.narrativeAnswer,voice:'Zephyr',factualAudioReleases:0});
  console.log('[narrative browser] PASS '+q);
 }
 assert.deepEqual(report.pageErrors,[]);await page.screenshot({path:'docs/remediation-1-narrative-browser.png'});
}catch(e){report.failure=e.message;}finally{await fs.writeFile('docs/remediation-1-narrative-browser.json',JSON.stringify(report,null,2));await browser.close();}
console.log(JSON.stringify({passed:report.results.length,failure:report.failure,pageErrors:report.pageErrors}));if(report.failure)process.exitCode=1;
