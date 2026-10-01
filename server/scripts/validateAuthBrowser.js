// Real Chrome + built frontend + real auth/API/SQLite, isolated synthetic data only.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const directory=await fs.mkdtemp(path.join(os.tmpdir(),'svpcet-auth-browser-'));
process.env.DATABASE_PATH=path.join(directory,'test.sqlite');
delete process.env.DATABASE_URL;delete process.env.VERCEL;delete process.env.BLOB_READ_WRITE_TOKEN;
process.env.UPLOADS_DIR=path.join(directory,'uploads');process.env.NODE_ENV='test';
const {default:app}=await import('../app.js');
const {createAccount}=await import('../routes/auth.js');
const password='Synthetic browser password 123!';
for(const role of ['staff','admin'])await createAccount({name:`Test ${role}`,email:`${role}@example.test`,password,role});
const {chromium}=createRequire(import.meta.url)('C:/Users/kapil/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const server=app.listen(5180,'127.0.0.1');await new Promise(r=>server.once('listening',r));
const browser=await chromium.launch({channel:'chrome',headless:true});
const context=await browser.newContext();const page=await context.newPage();
const report={mode:'Real Chrome, built app, API and isolated operational SQLite',results:[],pageErrors:[]};
page.on('pageerror',e=>report.pageErrors.push(e.message));
const base='http://127.0.0.1:5180';
const pass=name=>{report.results.push({name,passed:true});console.log('[auth browser] PASS '+name);};
async function signin(role,email=`${role}@example.test`){
 await page.goto(base+'/login');
 await page.locator('.role-picker button').nth(role==='student'?0:role==='staff'?1:2).click();
 await page.locator('input[name=email]').fill(email);await page.locator('input[name=password]').fill(password);
 await page.locator('.auth-submit').click();await page.waitForURL(role==='student'?'**/apply':'**/console');
}
try{
 await page.goto(base+'/login');assert.ok((await page.locator('body').innerText()).includes('Sign in to your space.'));
 assert.equal(await page.locator('vite-error-overlay').count(),0);await page.screenshot({path:'docs/remediation-2-login-browser.png'});pass('Login design loads without error overlay');
 await page.evaluate(()=>{localStorage.setItem('pallotti-auth-session',JSON.stringify({role:'admin'}));localStorage.setItem('pallotti-demo-accounts',JSON.stringify([{password:'obsolete'}]));localStorage.setItem('application-draft-test','retain');});
 await page.goto(base+'/console/applications');await page.waitForURL('**/login');
 assert.equal(await page.evaluate(()=>localStorage.getItem('pallotti-auth-session')),null);assert.equal(await page.evaluate(()=>localStorage.getItem('pallotti-demo-accounts')),null);assert.equal(await page.evaluate(()=>localStorage.getItem('application-draft-test')),'retain');pass('Forged localStorage cannot open console; obsolete credentials removed without deleting drafts');
 await page.locator('input[name=email]').fill('staff@example.test');await page.locator('input[name=password]').fill('wrong');await page.locator('.auth-submit').click();await page.getByRole('alert').waitFor();assert.ok(page.url().endsWith('/login'));pass('Invalid login is rejected');
 await page.goto(base+'/signup');await page.locator('input[name=name]').fill('Synthetic student');await page.locator('input[name=email]').fill('student@example.test');await page.locator('input[name=password]').fill(password);await page.locator('.auth-submit').click();await page.waitForURL('**/apply');
 const me=await context.request.get(base+'/api/auth/me');assert.equal((await me.json()).user.role,'student');assert.equal(await page.evaluate(()=>document.cookie.includes('svpcet_session')),false);pass('Student signup persists server identity with HttpOnly cookie');
 await page.evaluate(()=>localStorage.setItem('pallotti-auth-session',JSON.stringify({role:'admin'})));await page.goto(base+'/console');await page.waitForURL('**/apply');assert.equal((await context.request.get(base+'/api/applications')).status(),403);pass('Authenticated student and tampered localStorage cannot access staff API or console');
 const draft=await context.request.post(base+'/api/applications/draft',{data:{name:'Synthetic student',phone:'0000000000',email:'student@example.test',courseInterest:'Test programme'}});assert.equal(draft.status(),201);const draftData=await draft.json();await page.goto(base+draftData.uploadUrl);
 await page.waitForFunction(()=>document.querySelector('input[name=name]')?.value==='Synthetic student');await page.locator('input[name=consent]').check();
 await page.locator('input[type=file]').setInputFiles({name:'synthetic-test.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\nSynthetic test document; not a real applicant.\n%%EOF')});
 await page.locator('.application-submit').click();await page.getByRole('heading',{name:'Application received.'}).waitFor();pass('Draft prefill and student submission with a synthetic attachment work');
 const studentCookies=await context.cookies();await page.getByRole('button',{name:'Log out',exact:true}).click();await page.waitForURL('**/login');assert.equal((await context.request.get(base+'/api/auth/me')).status(),401);pass('Logout revokes the server session');
 await signin('staff');await page.goto(base+'/console/applications');await page.getByText('Synthetic student',{exact:true}).first().waitFor();assert.equal((await context.request.get(base+'/api/auth/users')).status(),403);await page.screenshot({path:'docs/remediation-2-staff-browser.png'});pass('Staff login reads permitted application records but not admin users');
 await page.getByRole('button',{name:'Log out',exact:true}).click();await page.waitForURL('**/login');await signin('admin');assert.equal((await context.request.get(base+'/api/auth/users')).status(),200);pass('Admin login reads permitted admin data');
 const noCookie=await fetch(base+'/api/applications');assert.equal(noCookie.status,401);const replay=await fetch(base+'/api/auth/me',{headers:{Cookie:studentCookies.map(c=>c.name+'='+c.value).join('; ')}});assert.equal(replay.status,401);pass('Direct anonymous API access and logged-out cookie replay are rejected');
 assert.deepEqual(report.pageErrors,[]);
}catch(error){report.failure=error.message;process.exitCode=1;}
finally{await browser.close();await new Promise(r=>server.close(r));await fs.writeFile('docs/remediation-2-auth-browser.json',JSON.stringify(report,null,2));}
console.log(JSON.stringify({passed:report.results.length,failure:report.failure,pageErrors:report.pageErrors}));
