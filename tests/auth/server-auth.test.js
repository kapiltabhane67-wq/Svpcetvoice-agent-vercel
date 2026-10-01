import test,{after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const directory=fs.mkdtempSync(path.join(os.tmpdir(),'svpcet-auth-test-'));
process.env.DATABASE_PATH=path.join(directory,'operational.sqlite');
delete process.env.DATABASE_URL;delete process.env.VERCEL;
process.env.NODE_ENV='test';
const {default:app}=await import('../../server/app.js');
const {authStore}=await import('../../server/auth/store.js');
const {createAccount}=await import('../../server/routes/auth.js');
const {digest,cookieName,setCookie}=await import('../../server/auth/security.js');
const {verifyPassword,hashPassword}=await import('../../server/auth/passwords.js');
const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
const base=`http://127.0.0.1:${server.address().port}`;
const password='Test-only strong password 829!';
const accounts={};for(const role of ['student','staff','admin'])accounts[role]=await createAccount({name:`Test ${role}`,email:`${role}@example.test`,password,role});
beforeEach(async()=>{await authStore.query('DELETE FROM auth_throttles');});
after(async()=>{await new Promise(r=>server.close(r));});
async function request(url,{method='GET',body,cookie,headers={}}={}) {
  const res=await fetch(base+url,{method,headers:{...(body?{'Content-Type':'application/json','X-Requested-With':'SVPCET'}:{}),...(cookie?{Cookie:cookie}:{}),...headers},body:body?JSON.stringify(body):undefined});
  return {status:res.status,body:await res.json(),headers:res.headers,cookie:res.headers.getSetCookie().map(s=>s.split(';')[0]).join('; ')};
}
const login=async(role='student')=>request('/api/auth/login',{method:'POST',body:{email:`${role}@example.test`,password,role}});

test('anonymous direct applicant, lead, call and admin API reads return safe 401',async()=>{
  for(const url of ['/api/applications','/api/leads','/api/calls','/api','/api/auth/users']){
    const r=await request(url);assert.equal(r.status,401,url);assert.deepEqual(r.body,{error:'Sign in required.'});assert.equal(r.headers.get('cache-control'),'no-store');
  }
});
test('valid login establishes HttpOnly cookie; me exposes only safe server roles',async()=>{
  const r=await login();assert.equal(r.status,200);assert.match(r.headers.get('set-cookie'),/HttpOnly/);assert.match(r.headers.get('set-cookie'),/SameSite=Lax/);
  assert.deepEqual(Object.keys(r.body.user).sort(),['email','id','name','role']);assert.equal(r.body.user.role,'student');
  assert.equal((await request('/api/auth/me',{cookie:r.cookie})).body.user.id,accounts.student.id);
});
test('invalid password, unknown email and forged selected role all fail safely',async()=>{
  for(const body of [{email:'staff@example.test',password:'wrong'},{email:'missing@example.test',password},{email:'student@example.test',password,role:'admin'}]){
    const r=await request('/api/auth/login',{method:'POST',body});assert.equal(r.status,401);assert.deepEqual(r.body,{error:'Email, password or selected role is incorrect.'});
  }
});
test('student cannot access any staff/admin list even with role headers or forged cookies',async()=>{
  const s=await login();
  for(const url of ['/api/applications','/api/leads','/api/calls','/api/auth/users'])assert.equal((await request(url,{cookie:s.cookie+'; pallotti-auth-session=admin',headers:{'X-Role':'admin','X-User-Role':'staff'}})).status,403);
});
test('staff reads application/lead/call lists but cannot manage users',async()=>{
  const s=await login('staff');for(const url of ['/api/applications','/api/leads','/api/calls'])assert.equal((await request(url,{cookie:s.cookie})).status,200);
  assert.equal((await request('/api/auth/users',{cookie:s.cookie})).status,403);
  assert.equal((await request('/api/auth/users',{cookie:s.cookie,method:'POST',body:{name:'Forbidden',email:'forbidden@example.test',password,role:'admin'}})).status,403);
});
test('admin may read safe user data and provision staff',async()=>{
  const s=await login('admin');const r=await request('/api/auth/users',{cookie:s.cookie});assert.equal(r.status,200);assert.equal(r.body.users.length,3);assert.doesNotMatch(JSON.stringify(r.body),/password|token_hash/);
  const c=await request('/api/auth/users',{cookie:s.cookie,method:'POST',body:{name:'New staff',email:'newstaff@example.test',password,role:'staff'}});assert.equal(c.status,201);assert.equal(c.body.user.role,'staff');
});
test('signup creates only student and cannot elevate through any supplied field',async()=>{
  for(const role of ['staff','admin'])assert.equal((await request('/api/auth/signup',{method:'POST',body:{name:'X',email:`signup-${role}@example.test`,password,role}})).status,403);
  assert.equal((await request('/api/auth/signup',{method:'POST',body:{name:'X',email:'x@example.test',password,isAdmin:true}})).status,400);
  const r=await request('/api/auth/signup',{method:'POST',body:{name:'New student',email:'new@example.test',password}});assert.equal(r.status,201);assert.equal(r.body.user.role,'student');assert.ok(r.cookie);
});
test('passwords are salted scrypt hashes and raw session tokens are never stored',async()=>{
  const [u]=await authStore.query('SELECT * FROM auth_users WHERE id=?',[accounts.student.id]);assert.notEqual(u.password_hash,password);assert.match(u.password_hash,/^scrypt\$32768\$8\$3\$/);assert.equal(await verifyPassword(password,u.password_hash),true);assert.notEqual(await hashPassword(password),u.password_hash);
  const s=await login();const raw=s.cookie.split('=')[1];const [row]=await authStore.query('SELECT * FROM auth_sessions WHERE token_hash=?',[digest(raw)]);assert.ok(row);assert.notEqual(row.token_hash,raw);assert.doesNotMatch(JSON.stringify(row),new RegExp(raw));
});
test('logout revokes the session on the server and clears cookie; replay fails',async()=>{
  const s=await login();assert.equal((await request('/api/auth/logout',{method:'POST',body:{},cookie:s.cookie})).status,200);
  assert.equal((await request('/api/auth/me',{cookie:s.cookie})).status,401);
});
test('expired, random and duplicate session cookies cannot authenticate',async()=>{
  const s=await login();await authStore.query('UPDATE auth_sessions SET expires_at=0 WHERE token_hash=?',[digest(s.cookie.split('=')[1])]);
  for(const cookie of [s.cookie,`${cookieName()}=${'a'.repeat(43)}`,s.cookie+'; '+s.cookie])assert.equal((await request('/api/auth/me',{cookie})).status,401);
});
test('login rotates a supplied previous session and disabled accounts lose access',async()=>{
  const s=await login();const next=await request('/api/auth/login',{method:'POST',cookie:s.cookie,body:{email:'student@example.test',password}});assert.notEqual(next.cookie,s.cookie);assert.equal((await request('/api/auth/me',{cookie:s.cookie})).status,401);
  await authStore.query('UPDATE auth_users SET disabled=1 WHERE id=?',[accounts.student.id]);assert.equal((await request('/api/auth/me',{cookie:next.cookie})).status,401);
  await authStore.query('UPDATE auth_users SET disabled=0 WHERE id=?',[accounts.student.id]);
});
test('role changes in the database take effect without trusting a stale browser role',async()=>{
  const s=await login('staff');await authStore.query('UPDATE auth_users SET role=? WHERE id=?',['student',accounts.staff.id]);assert.equal((await request('/api/applications',{cookie:s.cookie})).status,403);await authStore.query('UPDATE auth_users SET role=? WHERE id=?',['staff',accounts.staff.id]);
});
test('CSRF, unexpected schemas and oversized authentication requests are rejected',async()=>{
  assert.equal((await request('/api/auth/login',{method:'POST',body:{email:'student@example.test',password},headers:{'X-Requested-With':''}})).status,403);
  assert.notEqual((await request('/api/auth/login',{method:'POST',body:{email:'student@example.test',password},headers:{Origin:'https://attacker.invalid'}})).status,200);
  for(const body of [[],{email:{'$ne':null},password},{email:'x',password,sql:'SELECT *'},{name:'a'.repeat(9000)}])assert.equal((await request('/api/auth/login',{method:'POST',body})).status,400);
});
test('auth throttling is persisted and forwarding-header spoofing cannot bypass local limits',async()=>{
  const until=(Math.floor(Date.now()/600000)+1)*600000;await authStore.query('INSERT INTO auth_throttles(bucket,hits,expires_at) VALUES(?,?,?)',[digest(`127.0.0.1|${until}`),20,until]);
  const r=await request('/api/auth/login',{method:'POST',body:{email:'student@example.test',password},headers:{'X-Forwarded-For':'8.8.8.8'}});assert.equal(r.status,429);assert.ok(r.headers.get('retry-after'));
});
test('server-authorized draft capability preserves normal student application workflow',async()=>{
  const draft=await request('/api/applications/draft',{method:'POST',body:{name:'Synthetic applicant',phone:'0000000000',email:'draft@example.test',courseInterest:'Test programme'}});assert.equal(draft.status,201);
  const query=new URL(draft.body.uploadUrl,base).searchParams;
  assert.equal((await request(`/api/applications/draft/${query.get('draft')}`)).status,404);
  assert.equal((await request(`/api/applications/draft/${query.get('draft')}?token=wrong`)).status,404);
  const own=await request(`/api/applications/draft/${query.get('draft')}?token=${query.get('token')}`);assert.equal(own.status,200);assert.equal(own.body.application.name,'Synthetic applicant');assert.ok(!('accessToken' in own.body.application));
  const form=new FormData();for(const [k,v]of Object.entries({draftId:query.get('draft'),token:query.get('token'),name:'Synthetic applicant',phone:'0000000000',email:'draft@example.test',courseInterest:'Test programme'}))form.append(k,v);
  const submitted=await fetch(base+'/api/applications',{method:'POST',body:form});assert.equal(submitted.status,201);assert.equal((await submitted.json()).application.status,'submitted');
  assert.equal((await request('/api/applications')).status,401);const staff=await login('staff');const list=await request('/api/applications',{cookie:staff.cookie});assert.ok(list.body.some(a=>a.id===query.get('draft')));
});
test('public voice call logs require their own visitor capability for end/readback',async()=>{
  const call=await request('/api/calls/start',{method:'POST',body:{}});assert.equal(call.status,201);assert.ok(call.cookie);
  const body={id:call.body.id,transcript:[{text:'Synthetic private test'}]};assert.equal((await request('/api/calls/end',{method:'POST',body})).status,401);
  const another=await request('/api/calls/start',{method:'POST',body:{}});assert.equal((await request('/api/calls/end',{method:'POST',body,cookie:another.cookie})).status,403);
  assert.equal((await request('/api/calls/end',{method:'POST',body,cookie:call.cookie})).status,200);
});
test('callback lookup cannot expose or modify another visitor lead by name, phone or ID',async()=>{
  const lead=await request('/api/leads',{method:'POST',body:{name:'Synthetic private lead',phone:'0000000000'}});assert.equal(lead.status,201);
  const body={leadId:lead.body.id,date:'2026-10-01',time:'10:00'};assert.equal((await request('/api/callbacks',{method:'POST',body})).status,401);
  assert.equal((await request('/api/callbacks',{method:'POST',body,cookie:lead.cookie})).status,201);
  const other=await request('/api/callbacks',{method:'POST',body:{name:'Synthetic private lead',phone:'0000000000',date:'2026-10-02',time:'11:00'}});assert.equal(other.status,201);assert.notEqual(other.body.id,lead.body.id);
});
test('auth schema is idempotent and rejects invalid roles at database level',async()=>{
  const before=await authStore.query('SELECT COUNT(*) AS n FROM auth_users');await authStore.migrate();await authStore.migrate();assert.deepEqual(await authStore.query('SELECT COUNT(*) AS n FROM auth_users'),before);
  await assert.rejects(()=>authStore.query('UPDATE auth_users SET role=? WHERE id=?',['superuser',accounts.student.id]));
});
test('production cookies are host-bound Secure HttpOnly; no browser-readable tokens',()=>{
  const prior=process.env.NODE_ENV;process.env.NODE_ENV='production';let captured;
  setCookie({cookie:(...args)=>captured=args},'test');assert.equal(captured[0],'__Host-svpcet_session');assert.equal(captured[2].secure,true);assert.equal(captured[2].httpOnly,true);assert.equal(captured[2].path,'/');assert.ok(!captured[2].domain);process.env.NODE_ENV=prior;
});
test('cookie-authorized call/callback mutations reject HTML-form CSRF requests',async()=>{
  for(const url of ['/api/calls/end','/api/callbacks']){
    const r=await fetch(base+url,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'id=other'});assert.equal(r.status,415);
  }
});
test('authentication dependency failure is safe 503, not access or stack disclosure',async()=>{
  const s=await login();const real=authStore.query;
  try {
    authStore.query=async()=>{throw new Error('postgres://secret-password@example.invalid/private SQL SELECT *');};
    const r=await request('/api/applications',{cookie:s.cookie});assert.equal(r.status,503);assert.deepEqual(r.body,{error:'Authentication service temporarily unavailable.'});
  }finally{authStore.query=real;}
});
test('concurrent duplicate provisioning creates one account and cannot overwrite a role',async()=>{
  const input={name:'Unique',email:'unique@example.test',password,role:'student'};
  const created=await Promise.all([createAccount(input),createAccount({...input,email:'UNIQUE@example.test'})]);assert.equal(created.filter(Boolean).length,1);
  assert.equal(await createAccount({...input,role:'admin'}),null);const [row]=await authStore.query('SELECT role FROM auth_users WHERE email=?',[input.email]);assert.equal(row.role,'student');
});
