import express from 'express';
import crypto from 'node:crypto';
import { queryKnowledge } from '../knowledge/service/queryKnowledge.js';
import { validateKnowledgeRequest,BODY_LIMIT } from '../knowledge/service/validation.js';
import { managedKnowledge } from '../knowledge/managed/service.js';
import { signAnswer,verifySpeech } from '../knowledge/managed/grounding.js';

export async function queryWithUploads(request,{managed=managedKnowledge,central=queryKnowledge}={}) {
  let uploadFailure=null;
  try {
    const answer=await managed.query(request.question,request.conversationContext);
    if(answer)return answer;
  } catch (error) {
    // Uploaded documents are unavailable; the central typed/RAG service can still answer.
    uploadFailure=error.code==='KNOWLEDGE_MODEL_RATE_LIMITED'?error.code:'UPLOADED_KNOWLEDGE_UNAVAILABLE';
  }
  const result=await central(request);
  if(uploadFailure&&['not_found','low_confidence'].includes(result.status))
    return {status:'service_unavailable',updatedContext:result.updatedContext||request.conversationContext||{},facts:[],evidence:[],warnings:[{code:uploadFailure}]};
  const text=[result.canonicalAnswer,result.narrativeAnswer?.text].filter(Boolean).join(' ');
  const hours=/\b(?:opening|closing|library|office)\b.*\bhours\b|\b(?:open|close)\b.*\btime\b/i.test(request.question);
  const timetable=/\b(?:class|cse|first year|semester)\b.*\btimetable\b|\btimetable\b.*\b(?:class|tomorrow)\b/i.test(request.question);
  if(result.status==='ok'&&((hours&&!/\b\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m|p\.m)|\b(?:hours|monday|tuesday|daily)\b/i.test(text))||(timetable&&/eligibility|admission_overview/.test(result.intent||''))))
    return {...result,status:'not_found',canonicalAnswer:null,narrativeAnswer:null,facts:[],evidence:[]};
  return result;
}

export function createKnowledgeRateLimiter({limit=30,windowMs=60000,maxKeys=10000,now=Date.now}={}) {
  const keys=new Map(),salt=crypto.randomBytes(32);
  return (req,res,next)=>{
    const stamp=now();for(const [key,bucket] of keys)if(bucket.until<=stamp)keys.delete(key);
    // Do not trust client-provided X-Forwarded-For. This is a conservative per-process limit.
    const key=crypto.createHmac('sha256',salt).update(req.socket.remoteAddress||'unknown').digest('hex');
    let bucket=keys.get(key);
    if(!bucket&&keys.size>=maxKeys)return res.status(429).json({error:{code:'RATE_LIMITED',message:'Please try again shortly.'}});
    if(!bucket){bucket={count:0,until:stamp+windowMs};keys.set(key,bucket);}
    bucket.count++;
    if(bucket.count>limit){res.setHeader('Retry-After',Math.ceil((bucket.until-stamp)/1000));return res.status(429).json({error:{code:'RATE_LIMITED',message:'Please try again shortly.'}});}
    next();
  };
}

export function createKnowledgeRouter({service=queryWithUploads,rateLimiter=createKnowledgeRateLimiter()}={}) {
  const router=express.Router();
  router.use((_req,res,next)=>{res.setHeader('Cache-Control','no-store');next();});
  router.post('/verify-speech',rateLimiter,express.json({limit:'256kb'}),async(req,res)=>{
    try { res.json(await verifySpeech(req.body.receipts||req.body.receipt,req.body.text)); }
    catch { res.status(503).json({ok:false,error:'Unable to verify this response.'}); }
  });
  router.post('/query',rateLimiter,(req,res,next)=>{
    if(!req.is('application/json'))return res.status(415).json({error:{code:'JSON_REQUIRED',message:'Use application/json.'}});
    next();
  },express.json({limit:BODY_LIMIT,strict:true}),(req,res,next)=>{
    const valid=validateKnowledgeRequest(req.body);
    if(!valid.valid)return res.status(400).json({error:{code:'INVALID_REQUEST',message:valid.message}});
    const requestId=crypto.randomUUID();
    res.setHeader('X-Request-Id',requestId);
    Promise.resolve(service({question:valid.question,conversationContext:valid.context,accessClass:'public',requestContext:{requestId}}))
      .then(result=>res.status(result.status==='service_unavailable'?503:200).json({...result,speechReceipt:signAnswer(result)})).catch(next);
  });
  router.use((error,_req,res,_next)=>{
    const tooLarge=error.type==='entity.too.large';
    const invalid=error.type==='entity.parse.failed';
    res.status(tooLarge?413:invalid?400:503).json({...(!tooLarge&&!invalid?{status:'service_unavailable'}:{}),error:{code:tooLarge?'BODY_TOO_LARGE':invalid?'INVALID_JSON':'KNOWLEDGE_UNAVAILABLE',
      message:tooLarge?'Request body exceeds 8 KB.':invalid?'Invalid JSON request.':'Knowledge service is temporarily unavailable.'}});
  });
  return router;
}
export default createKnowledgeRouter();
