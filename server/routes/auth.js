import { Router, json } from 'express';
import { randomUUID } from 'node:crypto';
import { authStore } from '../auth/store.js';
import { hashPassword, validPassword, verifyPassword } from '../auth/passwords.js';
import { authRateLimit, currentUser, digest, issueSession, mutationGuard, readToken, requireRoles, safeUser, setCookie, unavailable } from '../auth/security.js';

const router=Router();
router.use((_req,res,next)=>{res.set('Cache-Control','no-store');next();});
router.use(json({limit:'8kb',strict:true}));
router.use('/users',requireRoles('admin'));
router.use(mutationGuard);
const object=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>keys.includes(k));
export function accountInput(v) {
  return object(v,['name','email','password','role'])&&typeof v.name==='string'&&v.name.trim().length>=1&&v.name.length<=100
    &&typeof v.email==='string'&&v.email.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)
    &&validPassword(v.password)&&['student','staff','admin'].includes(v.role||'student');
}
export async function createAccount({name,email,password,role='student'}) {
  const user={id:randomUUID(),name:name.trim(),email:email.trim().toLowerCase(),role};
  const hash=await hashPassword(password);
  const rows=await authStore.query(`INSERT INTO auth_users(id,email,name,password_hash,role,created_at) VALUES(?,?,?,?,?,?)
    ON CONFLICT(email) DO NOTHING RETURNING id`,[user.id,user.email,user.name,hash,role,Date.now()]);
  return rows.length?user:null;
}
router.post('/signup',authRateLimit,async(req,res)=>{
  if(!accountInput(req.body))return res.status(400).json({error:'Provide a name, valid email and a password of 12–256 bytes/characters within the stated limits.'});
  if(req.body.role&&req.body.role!=='student')return res.status(403).json({error:'Staff and administrator accounts must be provisioned by an administrator.'});
  try {
    const user=await createAccount({...req.body,role:'student'});
    if(!user)return res.status(409).json({error:'Unable to create this account. Try signing in or contact the administrator.'});
    await issueSession(req,res,user);res.status(201).json({user:safeUser(user)});
  }catch{return unavailable(res);}
});
router.post('/login',authRateLimit,async(req,res)=>{
  const b=req.body;
  if(!object(b,['email','password','role','remember'])||typeof b.email!=='string'||b.email.length>254||typeof b.password!=='string'||Buffer.byteLength(b.password)>256||
    b.remember!==undefined&&typeof b.remember!=='boolean'||b.role!==undefined&&!['student','staff','admin'].includes(b.role))return res.status(400).json({error:'Invalid login request.'});
  try {
    const [user]=await authStore.query('SELECT * FROM auth_users WHERE email=?',[b.email.trim().toLowerCase()]);
    const valid=await verifyPassword(b.password,user?.password_hash);
    if(!valid||user.disabled||b.role&&b.role!==user.role)return res.status(401).json({error:'Email, password or selected role is incorrect.'});
    await issueSession(req,res,user,b.remember);res.json({user:safeUser(user)});
  }catch{return unavailable(res);}
});
router.get('/me',async(req,res)=>{
  try {const user=await currentUser(req);return user?res.json({user:safeUser(user)}):res.status(401).json({error:'Sign in required.'});}
  catch{return unavailable(res);}
});
router.post('/logout',async(req,res)=>{
  try {
    const token=readToken(req);if(token)await authStore.query('DELETE FROM auth_sessions WHERE token_hash=?',[digest(token)]);
    const guest=readToken(req,true);if(guest)await authStore.query('DELETE FROM auth_visitors WHERE token_hash=?',[digest(guest)]);
    setCookie(res,'',{maxAge:0});setCookie(res,'',{visitor:true,maxAge:0});res.json({ok:true});
  }catch{return unavailable(res);}
});
router.get('/users',requireRoles('admin'),async(_req,res)=>{
  try{res.json({users:(await authStore.query('SELECT id,name,email,role FROM auth_users ORDER BY created_at')).map(safeUser)});}catch{return unavailable(res);}
});
router.post('/users',requireRoles('admin'),authRateLimit,async(req,res)=>{
  if(!accountInput(req.body))return res.status(400).json({error:'Invalid account details. Password must have at least 12 characters and at most 256 UTF-8 bytes.'});
  try{const user=await createAccount(req.body);return user?res.status(201).json({user:safeUser(user)}):res.status(409).json({error:'Unable to create this account.'});}catch{return unavailable(res);}
});
router.use((_error,_req,res,_next)=>res.status(400).json({error:'Invalid authentication request.'}));
export default router;
