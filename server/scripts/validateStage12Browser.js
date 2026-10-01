// Actual Chrome/production bundle + Stage-8 API. Live transport events are injected,
// not represented as a human microphone or provider speech-fidelity test.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('C:/Users/kapil/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
const page=await browser.newPage();
const report={mode:'Real Chrome, built app and real Stage-8 API; injected Live events and explicit fault cases. No latency benchmark.',results:[],gaps:[],pageErrors:[]};
page.on('pageerror',e=>report.pageErrors.push(e.message));
await page.addInitScript(()=>{
 window.audioReleases=0;window.socketSequence=0;
 const start=AudioBufferSourceNode.prototype.start;
 AudioBufferSourceNode.prototype.start=function(...args){window.audioReleases++;return start.apply(this,args);};
 class Socket{
  static OPEN=1;static CLOSING=2;readyState=0;
  constructor(){window.diagnosticSocket=this;window.socketSequence++;const timer=setInterval(()=>{if(this.onopen){clearInterval(timer);this.readyState=1;this.onopen();}},10);}
  send(raw){const v=JSON.parse(raw);if(v.setup){window.voice=v.setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName;queueMicrotask(()=>this.emit({setupComplete:{}}));}}
  emit(value){this.onmessage?.({data:JSON.stringify(value)});}
  close(){this.readyState=3;}
 }
 window.WebSocket=Socket;
});
await page.route('**/api/session?*',r=>r.fulfill({json:{token:'diagnostic',model:'diagnostic',instructions:'diagnostic',openingLine:'Hello.'}}));
await page.route('**/api/calls/**',r=>r.fulfill({json:{id:'stage12-no-persistence'}}));
let activeQuestion='',fixture=null,latest=null,lastRequest=null;
await page.route('**/api/knowledge/query',async route=>{
 const request=route.request().postDataJSON();const targeted=request.question===activeQuestion;
 if(targeted&&fixture){const captured={...fixture};lastRequest=request;latest=captured;if(captured.delay)await new Promise(r=>setTimeout(r,captured.delay));await route.fulfill({status:captured.status==='service_unavailable'?503:200,json:captured}).catch(()=>{});}
 else{const response=await route.fetch();if(targeted){lastRequest=request;latest=await response.json();}await route.fulfill({response}).catch(()=>{});}
});
async function openFresh(){
 const wrap=page.getByRole('button',{name:/Wrap it up/});if(await wrap.isVisible())await wrap.click();
 const previous=await page.evaluate(()=>window.socketSequence);
 await page.getByRole('button',{name:/Talk to Admissions/}).first().click();
 await page.waitForFunction(p=>window.voice==='Zephyr'&&window.socketSequence>p,previous);
 await page.evaluate(()=>{window.audioReleases=0;});
}
async function ask(question,expected){
 activeQuestion=question;latest=null;lastRequest=null;
 const before=await page.locator('.transcript-line.aanya').count();
 await page.evaluate(q=>{const s=window.diagnosticSocket;s.emit({serverContent:{inputTranscription:{text:q,finished:true}}});s.emit({serverContent:{outputTranscription:{text:'UNSUPPORTED The fee is 999999.'},modelTurn:{parts:[{inlineData:{data:'AAAAAA=='}}]},turnComplete:true}});},question);
 await page.waitForFunction(n=>document.querySelectorAll('.transcript-line.aanya').length>n,before,{timeout:25000});
 const text=await page.locator('.transcript-line.aanya').last().innerText();
 assert.ok(latest);assert.equal(latest.status,expected);assert.ok(text.includes(`[${expected}]`));assert.ok(!text.includes('UNSUPPORTED'));
 assert.equal(await page.evaluate(()=>window.audioReleases),0);
 if(latest.canonicalAnswer&&!['restricted','needs_clarification'].includes(latest.status))assert.ok(text.includes(latest.canonicalAnswer));
 if(latest.status==='restricted')assert.ok(!text.includes('PRIVATE_PAYLOAD'));
 report.results.push({question,pass:true,status:latest.status,mode:fixture?'fault injection':'real Stage-8',requestContext:lastRequest.context,updatedContext:latest.updatedContext,canonicalAnswer:latest.canonicalAnswer,renderedText:text,evidence:latest.evidence?.map(e=>({sourceVersionId:e.sourceVersionId,sourceId:e.sourceId,page:e.page,academicYear:e.academicYear,chunkId:e.chunkId}))});
 if(latest.status==='ok'&&!latest.canonicalAnswer)report.gaps.push({question,reason:'Evidence retrieved but browser shows no approved answer text',evidenceCount:latest.evidence?.length});
 console.log(`[stage12 browser] ${question}: ${expected}`);
 return latest;
}
try{
 await page.goto('http://127.0.0.1:3199');await openFresh();
 await page.evaluate(()=>window.diagnosticSocket.emit({serverContent:{modelTurn:{parts:[{inlineData:{data:'AAAAAA=='}}]}}}));
 await page.waitForFunction(()=>window.audioReleases>0);report.results.push({case:'Opening PCM releases before transcript/generation/turn completion',pass:true,voice:await page.evaluate(()=>window.voice)});
 for(const[q,status]of[
  ['BTech first year OBC girls fee','ok'],['ENTC intake','ok'],['CSE first year eligibility','ok'],['CSE first year DTE code','ok'],['What is the BTech admission deadline?','ok'],
  ['BTech first year required documents','ok'],['What is the admissions contact phone number?','ok'],['What is the hostel fee?','ok'],
  ['Explain PET pattern','ok'],['Explain Ph.D. coursework','ok'],['What happens in a progress seminar?','ok'],['What hostel facilities are available?','ok'],
  ['Explain PET pattern and tell me the exact number of questions.','ok'],['AI course','needs_clarification']]){await openFresh();await ask(q,status);}
 await openFresh();await ask('CSE intake','ok');await ask('No, I meant IT','ok');assert.equal(latest.updatedContext.branch,'information_technology');
 await ask('MCA eligibility','ok');assert.equal(latest.updatedContext.program,'mca');assert.equal(latest.updatedContext.branch,null);
 await ask('Start over','not_found');assert.equal(latest.updatedContext.program,null);await ask('What is eligibility?','needs_clarification');assert.ok(latest.missing.includes('program'));
 await openFresh();await ask('B.Tech fee','needs_clarification');await ask('First year','needs_clarification');await ask('OBC girls','ok');assert.equal(latest.updatedContext.gender,'female');assert.equal(latest.updatedContext.admissionRoute,'first_year');
 for(const status of ['low_confidence','conflict','not_found','historical_only','restricted','service_unavailable']){fixture={status,canonicalAnswer:status==='restricted'?'PRIVATE_PAYLOAD':'No current value is confirmed.',updatedContext:{program:'btech'}};await openFresh();await ask('What is the fee?',status);}
 await openFresh();fixture={status:'ok',canonicalAnswer:'STALE_FORBIDDEN',updatedContext:{program:'bca'},delay:600};activeQuestion='Old fee question';
 const requested=page.waitForRequest(r=>r.url().endsWith('/api/knowledge/query')&&r.postDataJSON().question===activeQuestion);
 await page.evaluate(()=>window.diagnosticSocket.emit({serverContent:{inputTranscription:{text:'Old fee question',finished:true},turnComplete:true}}));await requested;
 await page.evaluate(()=>window.diagnosticSocket.emit({serverContent:{interrupted:true}}));fixture={status:'ok',canonicalAnswer:'Replacement verified response.',updatedContext:{program:'btech',branch:'information_technology'}};
 await ask('No, I meant IT intake','ok');await page.waitForTimeout(700);assert.ok(!(await page.locator('.mrunmay-transcript').innerText()).includes('STALE_FORBIDDEN'));report.results.push({case:'Stale interrupted result discarded',pass:true});
 assert.deepEqual(report.pageErrors,[]);await page.screenshot({path:'docs/stage-12-browser.png'});
}catch(e){report.failure=e.message;console.error(e.message);}finally{await fs.writeFile('docs/stage-12-browser.json',JSON.stringify(report,null,2));await browser.close();}
console.log(JSON.stringify({passed:report.results.length,failure:report.failure,gaps:report.gaps}));if(report.failure)process.exitCode=1;
