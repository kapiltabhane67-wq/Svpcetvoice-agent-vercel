import { createHash, randomBytes } from 'node:crypto';
import { authStore } from './store.js';

export const digest = value => createHash('sha256').update(value).digest('hex');
const secure = () => process.env.NODE_ENV==='production'||Boolean(process.env.VERCEL);
export const cookieName = (visitor=false) => `${secure()?'__Host-':''}svpcet_${visitor?'visitor':'session'}`;
export function readToken(req,visitor=false) {
  const prefix=cookieName(visitor)+'=';
  const values=(req.headers.cookie||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(prefix));
  const value=values.length===1?values[0].slice(prefix.length):'';
  return /^[A-Za-z0-9_-]{43}$/.test(value)?value:null;
}
export function setCookie(res,token,{visitor=false,maxAge}={}) {
  res.cookie(cookieName(visitor),token,{httpOnly:true,secure:secure(),sameSite:'lax',path:'/',...(maxAge===undefined?{}:{maxAge})});
}
export const safeUser = user => ({id:user.id,email:user.email,name:user.name,role:user.role});
export const unavailable = res => res.status(503).json({error:'Authentication service temporarily unavailable.'});
export async function currentUser(req) {
  if(req.authChecked)return req.authUser;
  req.authChecked=true;
  const token=readToken(req);
  if(!token)return null;
  const [user]=await authStore.query(`SELECT u.id,u.name,u.email,u.role FROM auth_sessions s JOIN auth_users u ON u.id=s.user_id
    WHERE s.token_hash=? AND s.expires_at>? AND u.disabled=0`,[digest(token),Date.now()]);
  req.authUser=user||null;return req.authUser;
}
export function requireRoles(...roles) {
  return async(req,res,next)=>{
    res.set('Cache-Control','no-store');
    try {
      const user=await currentUser(req);
      if(!user)return res.status(401).json({error:'Sign in required.'});
      if(!roles.includes(user.role))return res.status(403).json({error:'Access denied.'});
      next();
    }catch{return unavailable(res);}
  };
}
// The page and API share one origin in production; that origin is always trusted.
export const isSameOrigin=(req,origin)=>Boolean(origin)&&origin===`${req.protocol}://${req.get('host')}`;
export function mutationGuard(req,res,next) {
  if(['GET','HEAD','OPTIONS'].includes(req.method))return next();
  // A non-simple request header plus explicit Origin validation prevents cookie CSRF,
  // including login CSRF. CLI clients may omit Origin but must supply the header.
  if(req.get('X-Requested-With')!=='SVPCET')return res.status(403).json({error:'Request origin verification failed.'});
  const origin=req.get('Origin');
  const configured=[...(process.env.CLIENT_ORIGIN||'').split(','),process.env.PUBLIC_BASE_URL,
    process.env.VERCEL_URL?`https://${process.env.VERCEL_URL}`:null].filter(Boolean).map(s=>s.trim());
  const local=!secure()&&origin&&/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin);
  if(origin&&!configured.includes(origin)&&!local&&!isSameOrigin(req,origin))return res.status(403).json({error:'Request origin verification failed.'});
  next();
}
export async function issueSession(req,res,user,remember=false) {
  const previous=readToken(req);
  if(previous)await authStore.query('DELETE FROM auth_sessions WHERE token_hash=?',[digest(previous)]);
  const token=randomBytes(32).toString('base64url'),now=Date.now(),ttl=(remember?7*24:8)*60*60*1000;
  await authStore.query('INSERT INTO auth_sessions(token_hash,user_id,expires_at,created_at) VALUES(?,?,?,?)',[digest(token),user.id,now+ttl,now]);
  setCookie(res,token,remember?{maxAge:ttl}:{});
}
export async function cleanExpired() {
  const now=Date.now();
  await authStore.query('DELETE FROM auth_sessions WHERE expires_at<=?',[now]);
  await authStore.query('DELETE FROM auth_visitors WHERE expires_at<=?',[now]);
  await authStore.query('DELETE FROM auth_throttles WHERE expires_at<=?',[now]);
}
export async function authRateLimit(req,res,next) {
  try {
    await cleanExpired();
    const until=(Math.floor(Date.now()/600000)+1)*600000;
    // Shared DB counters survive restarts/multiple instances; do not trust a role or email in this key.
    const address=process.env.VERCEL?req.ip:req.socket.remoteAddress;
    const bucket=digest(`${address}|${until}`);
    const [row]=await authStore.query(`INSERT INTO auth_throttles(bucket,hits,expires_at) VALUES(?,1,?)
      ON CONFLICT(bucket) DO UPDATE SET hits=auth_throttles.hits+1 RETURNING hits`,[bucket,until]);
    if(Number(row.hits)>20){res.set('Retry-After',String(Math.ceil((until-Date.now())/1000)));return res.status(429).json({error:'Too many authentication attempts. Please try again later.'});}
    next();
  }catch{return unavailable(res);}
}

// Public voice workflows keep working without login. Possession of a server-issued
// HttpOnly visitor cookie authorizes only records created in that browser, never lists.
export async function visitor(req,res,create=false) {
  if(req.visitorHash)return req.visitorHash;
  const token=readToken(req,true),now=Date.now();
  if(token){const [row]=await authStore.query('SELECT token_hash FROM auth_visitors WHERE token_hash=? AND expires_at>?',[digest(token),now]);if(row)return req.visitorHash=row.token_hash;}
  if(!create)return null;
  const fresh=randomBytes(32).toString('base64url'),hash=digest(fresh),ttl=24*60*60*1000;
  await authStore.query('INSERT INTO auth_visitors(token_hash,expires_at) VALUES(?,?)',[hash,now+ttl]);
  setCookie(res,fresh,{visitor:true,maxAge:ttl});return req.visitorHash=hash;
}
export async function grantRecord(req,res,type,id) {
  const hash=await visitor(req,res,true);
  await authStore.query('INSERT INTO auth_record_grants(visitor_hash,record_type,record_id) VALUES(?,?,?) ON CONFLICT DO NOTHING',[hash,type,id]);
}
export async function ownedRecords(req,res,type) {
  const hash=await visitor(req,res);
  if(!hash)return new Set();
  const rows=await authStore.query('SELECT record_id FROM auth_record_grants WHERE visitor_hash=? AND record_type=?',[hash,type]);
  return new Set(rows.map(row=>row.record_id));
}
export async function recordDenialStatus(req,res) {
  return await visitor(req,res)||await currentUser(req)?403:401;
}
export function jsonMutationOnly(req,res,next) {
  // Public record mutations use JSON (a CORS-preflighted request), never a
  // cross-origin HTML form posting with the victim's visitor cookie.
  if(!['GET','HEAD','OPTIONS'].includes(req.method)&&!req.is('application/json'))return res.status(415).json({error:'JSON request required.'});
  next();
}
