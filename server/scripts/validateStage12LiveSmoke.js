// One functional provider smoke, not a latency or speech-fidelity experiment.
import {createRequire} from 'node:module';
import fs from 'node:fs/promises';
const {chromium}=createRequire(import.meta.url)('C:/Users/kapil/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
const page=await browser.newPage();
const report={mode:'Real Gemini Live + Stage-8; text-injected ENTC question; fake silent microphone. Not a human speech-recognition test.',events:[]};
await page.addInitScript(()=>{
 window.liveEvents=[];window.audioReleases=0;
 const Native=WebSocket;
 window.WebSocket=class extends Native{
  constructor(...args){super(...args);window.liveSocket=this;this.addEventListener('message',async({data})=>{const v=JSON.parse(typeof data==='string'?data:await data.text());window.liveEvents.push({setup:!!v.setupComplete,tools:(v.toolCall?.functionCalls||[]).map(t=>t.name),audioChunks:(v.serverContent?.modelTurn?.parts||[]).filter(p=>p.inlineData).length,complete:!!v.serverContent?.turnComplete,error:!!v.error});});}
  send(raw){const v=JSON.parse(raw);if(v.setup)window.configuredVoice=v.setup.generationConfig?.speechConfig?.voiceConfig?.prebuiltVoiceConfig?.voiceName;return super.send(raw);}
 };
 const start=AudioBufferSourceNode.prototype.start;
 AudioBufferSourceNode.prototype.start=function(...args){window.audioReleases++;return start.apply(this,args);};
});
await page.route('**/api/calls/**',r=>r.fulfill({json:{id:'stage12-no-persistence'}}));
page.on('response',async response=>{if(response.url().endsWith('/api/knowledge/query')&&/ENTC/i.test(response.request().postDataJSON()?.question||'')){try{const r=await response.json();report.knowledge={status:r.status,canonicalAnswer:r.canonicalAnswer,evidence:r.evidence?.map(e=>({sourceVersionId:e.sourceVersionId,sourceId:e.sourceId,academicYear:e.academicYear,page:e.page}))};}catch{}}});
try{
 await page.goto('http://127.0.0.1:3199');await page.getByRole('button',{name:/Talk to Admissions/}).first().click();
 await page.waitForFunction(()=>window.liveEvents?.some(e=>e.complete),null,{timeout:45000});
 report.greetingAudioReleases=await page.evaluate(()=>window.audioReleases);report.voice=await page.evaluate(()=>window.configuredVoice);
 await page.evaluate(()=>{window.audioReleases=0;window.liveSocket.send(JSON.stringify({realtimeInput:{text:'What is the sanctioned intake for ENTC?'}}));window.liveSocket.send(JSON.stringify({realtimeInput:{audioStreamEnd:true}}));});
 await page.waitForFunction(()=>Array.from(document.querySelectorAll('.transcript-line.aanya')).some(e=>e.textContent.includes('[ok]')),null,{timeout:30000});
 await page.waitForFunction(()=>window.liveEvents.filter(e=>e.complete).length>=2,null,{timeout:30000});
 report.factualAudioReleases=await page.evaluate(()=>window.audioReleases);
 report.renderedAnswer=await page.locator('.transcript-line.aanya').last().innerText();
 report.pass=report.voice==='Zephyr'&&report.greetingAudioReleases>0&&report.knowledge?.status==='ok'&&report.factualAudioReleases===0&&report.renderedAnswer.includes(report.knowledge.canonicalAnswer)&&/intake 60/.test(report.knowledge.canonicalAnswer);
}catch(e){report.pass=false;report.failure=e.name;report.uiError=await page.locator('.voice-error').allTextContents();}
finally{report.events=await page.evaluate(()=>window.liveEvents||[]);report.knowledgeToolObserved=report.events.some(e=>e.tools.includes('query_svpcet_knowledge'));report.pass=report.pass&&report.knowledgeToolObserved;await fs.writeFile('docs/stage-12-live-smoke.json',JSON.stringify(report,null,2));await browser.close();}
console.log(JSON.stringify(report));if(!report.pass)process.exitCode=1;
