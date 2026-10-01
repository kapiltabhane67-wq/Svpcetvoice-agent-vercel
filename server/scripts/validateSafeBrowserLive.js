// One real-provider browser smoke test. Text input, not a human microphone test.
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
const require=createRequire(import.meta.url);
const {chromium}=require('C:/Users/kapil/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
const page=await browser.newPage();
const report={mode:'real Gemini Live, real Stage-8 API, text-injected question, fake silent microphone',events:[]};
await page.addInitScript(()=>{
  window.liveEvents=[];window.audioReleases=0;
  const Native=window.WebSocket;
  window.WebSocket=class extends Native{
    constructor(...args){super(...args);window.liveSocket=this;this.addEventListener('message',async({data})=>{
      const value=JSON.parse(typeof data==='string'?data:await data.text());
      window.liveEvents.push({at:performance.now(),setup:Boolean(value.setupComplete),toolNames:(value.toolCall?.functionCalls||[]).map(c=>c.name),transcript:value.serverContent?.outputTranscription?.text||'',complete:Boolean(value.serverContent?.turnComplete),audioChunks:(value.serverContent?.modelTurn?.parts||[]).filter(p=>p.inlineData).length,error:Boolean(value.error)});
    });}
  };
  const start=AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start=function(...args){window.audioReleases++;return start.apply(this,args);};
});
await page.route('**/api/calls/**',r=>r.fulfill({json:{id:'diagnostic-no-persistence'}}));
page.on('response',async response=>{if(response.url().endsWith('/api/knowledge/query')){const result=await response.json();report.knowledge={status:result.status,canonicalAnswer:result.canonicalAnswer};}});
try{
  await page.goto('http://127.0.0.1:3199');
  await page.getByRole('button',{name:/Talk to Admissions/}).first().click();
  await page.waitForFunction(()=>window.liveEvents?.some(e=>e.complete),null,{timeout:45000});
  report.greetingAudioReleases=await page.evaluate(()=>window.audioReleases);
  const started=Date.now();
  await page.evaluate(()=>{window.audioReleases=0;window.liveSocket.send(JSON.stringify({realtimeInput:{text:'What is the sanctioned intake for ENTC?'}}));window.liveSocket.send(JSON.stringify({realtimeInput:{audioStreamEnd:true}}));});
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('.transcript-line.aanya')).some(e=>e.textContent.includes('[ok]')),null,{timeout:30000});
  report.textLatencyMs=Date.now()-started;
  await page.waitForFunction(()=>window.liveEvents.filter(e=>e.complete).length>=2,null,{timeout:30000});
  report.factualAudioReleases=await page.evaluate(()=>window.audioReleases);
  report.pass=report.knowledge?.status==='ok'&&report.factualAudioReleases===0;
}catch(error){report.pass=false;report.failure=error.name;report.uiError=await page.locator('.voice-error').allTextContents();}
finally{report.events=await page.evaluate(()=>window.liveEvents||[]);await fs.writeFile('docs/stage-9-safe-browser-live.json',JSON.stringify(report,null,2));await browser.close();}
console.log(JSON.stringify(report));
if(!report.pass)process.exitCode=1;
