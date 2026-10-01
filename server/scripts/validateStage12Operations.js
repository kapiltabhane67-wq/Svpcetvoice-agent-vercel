// Synthetic local operational acceptance only. Never loads server/.env.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createRequire } from 'node:module';
import { PDFDocument } from 'pdf-lib';
const require=createRequire(import.meta.url);
const {chromium}=require('C:/Users/kapil/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
await fs.mkdir('tmp',{recursive:true});
const temp=await fs.mkdtemp(path.resolve('tmp/stage12-operations-'));
for(const key of ['DATABASE_URL','KNOWLEDGE_DATABASE_URL','BLOB_READ_WRITE_TOKEN','GEMINI_API_KEY','VERCEL','PUBLIC_BASE_URL'])delete process.env[key];
Object.assign(process.env,{NODE_ENV:'test',DATABASE_PATH:path.join(temp,'operations.sqlite'),UPLOADS_DIR:path.join(temp,'uploads')});
// Seed empty stores BEFORE importing app: prevent migration of real legacy records.
const seed=new DatabaseSync(process.env.DATABASE_PATH);
seed.exec('CREATE TABLE agent_stores(name TEXT PRIMARY KEY,records TEXT NOT NULL,updated_at TEXT NOT NULL)');
for(const name of ['leads','calls','applications'])seed.prepare('INSERT INTO agent_stores VALUES(?,?,?)').run(name,'[]',new Date().toISOString());
seed.close();
const {default:app}=await import('../app.js');
const server=await new Promise(resolve=>{const s=app.listen(5180,'127.0.0.1',()=>resolve(s));});
const base='http://127.0.0.1:5180';
const report={createdAt:new Date().toISOString(),isolation:'Synthetic empty SQLite + temporary disk uploads; no provider calls, no real records',results:[],blockers:[],notVerified:['Cloud Blob storage','Operational Neon writes','Real document AI extraction','Real human microphone/Gemini session']};
async function check(name,fn){try{await fn();report.results.push({name,pass:true});}catch(e){report.results.push({name,pass:false,error:e.message});}console.log(`[stage12 ops] ${name}: ${report.results.at(-1).pass?'PASS':'FAIL'}`);}
async function api(url,body){const r=await fetch(base+url,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:undefined);return{status:r.status,data:await r.json()};}
const browser=await chromium.launch({channel:'chrome',headless:true});
const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
let draft,lead,call;
try{
 await check('Health preserves operational success during knowledge outage',async()=>{const r=await api('/api/health');assert.equal(r.status,200);assert.equal(r.data.ok,true);assert.equal(r.data.degraded,true);assert.equal(r.data.knowledge.status,'service_unavailable');});
 await check('Retired endpoints stay retired',async()=>{for(const endpoint of ['/api/website','/api/telephony'])assert.equal((await api(endpoint)).status,410);});
 await check('Draft validation rejects missing fields',async()=>assert.equal((await api('/api/applications/draft',{name:'Stage12 Synthetic'})).status,400));
 await check('Create synthetic draft and reject wrong access token',async()=>{const r=await api('/api/applications/draft',{name:'Stage12 Synthetic',phone:'0000000000',email:'stage12@example.invalid',courseInterest:'B.Tech'});assert.equal(r.status,201);draft=r.data;assert.equal((await api('/api/applications/draft/'+draft.application.id+'?token=wrong')).status,404);assert.ok(!('accessToken' in draft.application));});
 await check('Invalid login rejects credentials',async()=>{await page.goto(base+'/login');await page.locator('[name=email]').fill('invalid@example.invalid');await page.locator('[name=password]').fill('invalid');await page.locator('.auth-submit').click();await page.getByRole('alert').waitFor();assert.match(await page.getByRole('alert').innerText(),/do not match/);});
 for(const [role,email,destination]of[['Student / User','student@example.com','/apply'],['Staff','staff@pallottiengineeringcollege.edu.in','/console'],['Admin','admin@pallottiengineeringcollege.edu.in','/console']])await check(role+' demo login navigation',async()=>{await page.goto(base+'/login');await page.locator('.role-picker button').filter({hasText:role}).click();await page.locator('[name=email]').fill(email);await page.locator('[name=password]').fill('Password123');await page.locator('.auth-submit').click();await page.waitForURL(base+destination);});
 await check('New student signup',async()=>{await page.goto(base+'/signup');await page.locator('[name=name]').fill('Stage12 Synthetic');await page.locator('[name=email]').fill('stage12@example.invalid');await page.locator('[name=password]').fill('Stage12-test-only');await page.locator('.auth-submit').click();await page.waitForURL(base+'/apply');});
 await check('Draft prefill, consent, PDF upload and rendered receipt',async()=>{assert.ok(draft);await page.goto(base+draft.uploadUrl);await page.waitForFunction(()=>document.querySelector('[name=name]')?.value==='Stage12 Synthetic');await page.locator('.application-submit').click();await page.getByRole('alert').waitFor();assert.match(await page.getByRole('alert').innerText(),/confirm/);const pdf=await PDFDocument.create();pdf.addPage().drawText('Stage12 synthetic upload. No personal records.');await page.locator('input[type=file]').setInputFiles({name:'stage12-synthetic.pdf',mimeType:'application/pdf',buffer:Buffer.from(await pdf.save())});await page.locator('[name=consent]').check();await page.locator('.application-submit').click();await page.getByRole('heading',{name:'Application received.'}).waitFor();const r=await api('/api/applications');const stored=r.data.find(a=>a.id===draft.application.id);assert.equal(stored.status,'submitted');assert.equal(stored.documents.length,1);assert.equal((await fs.readdir(process.env.UPLOADS_DIR)).length,1);});
 await check('Upload rejects forbidden MIME and files over 8 MB',async()=>{for(const[type,size]of[['text/plain',20],['application/pdf',8*1024*1024+1]]){const f=new FormData();f.append('documents',new Blob([new Uint8Array(size)],{type}),'invalid.pdf');const r=await fetch(base+'/api/applications',{method:'POST',body:f});assert.equal(r.status,400);}});
 await check('Lead create and callback persistence',async()=>{assert.equal((await api('/api/leads',{name:'Stage12 Synthetic'})).status,400);const r=await api('/api/leads',{name:'Stage12 Synthetic',phone:'0000000000',courseInterest:'B.Tech'});assert.equal(r.status,201);lead=r.data;const cb=await api('/api/callbacks',{leadId:lead.id,date:'2026-10-01',time:'10:00',reason:'Synthetic local test; no call scheduled externally'});assert.equal(cb.status,201);assert.equal((await api('/api/leads')).data.find(l=>l.id===lead.id).callback.date,'2026-10-01');});
 await check('Browser call logging start/end persistence',async()=>{const r=await api('/api/calls/start',{mode:'inbound'});assert.equal(r.status,201);call=r.data;assert.equal((await api('/api/calls/end',{id:call.id,outcome:'completed',transcript:[{role:'user',text:'Synthetic greeting'}]})).status,200);assert.equal((await api('/api/calls')).data.find(c=>c.id===call.id).outcome,'completed');});
 for(const route of ['/console','/console/applications','/console/phonebook','/console/calls','/console/callbacks','/console/configuration','/console/prompt','/console/tools','/console/knowledge'])await check('Console render '+route,async()=>{await page.goto(base+route);await page.locator('.console-page').waitFor();assert.ok((await page.locator('.console-page').innerText()).length>30);});
 await check('Application visible in staff console',async()=>{await page.goto(base+'/console/applications');await page.getByText('stage12@example.invalid',{exact:false}).first().waitFor();});
 await check('Logout removes local session',async()=>{await page.goto(base+'/console');await page.getByRole('button',{name:/log\s*out|sign out/i}).click();await page.waitForURL(base+'/login');assert.equal(await page.evaluate(()=>localStorage.getItem('pallotti-auth-session')),null);});
 await check('Persistence independently readable from SQLite',async()=>{const reader=new DatabaseSync(process.env.DATABASE_PATH,{readOnly:true});for(const name of ['applications','leads','calls'])assert.equal(JSON.parse(reader.prepare('SELECT records FROM agent_stores WHERE name=?').get(name).records).length,1);reader.close();});
 // Observe security gaps without touching production/student records.
 const anonymous=await browser.newPage();await anonymous.goto(base+'/console/applications');await anonymous.locator('.console-page').waitFor();
 const unauth=await api('/api/applications');
 if(unauth.status===200&&unauth.data.some(a=>a.id===draft?.application.id))report.blockers.push('Unauthenticated application API exposes synthetic applicant details; console route has no server authorization.');
 const plain=await page.evaluate(()=>JSON.parse(localStorage.getItem('pallotti-demo-accounts')||'[]').some(a=>a.password));
 if(plain)report.blockers.push('Demo account passwords are stored plaintext in browser localStorage; staff/admin identity is client-controlled.');
 report.pageErrors=errors;await page.screenshot({path:'docs/stage-12-operations.png'});
}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));await fs.writeFile('docs/stage-12-operations.json',JSON.stringify(report,null,2));}
console.log(JSON.stringify({passed:report.results.filter(r=>r.pass).length,total:report.results.length,blockers:report.blockers}));
if(report.results.some(r=>!r.pass))process.exitCode=1;
