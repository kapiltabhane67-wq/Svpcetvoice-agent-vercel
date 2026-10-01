import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {createKnowledgeRouter,createKnowledgeRateLimiter,queryWithUploads} from '../../server/routes/knowledge.js';

async function api(t,options={}) {
  const app=express();app.use('/api/knowledge',createKnowledgeRouter(options));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
  const url=`http://127.0.0.1:${server.address().port}/api/knowledge/query`;
  return (body,headers={'Content-Type':'application/json'})=>fetch(url,{method:'POST',headers,
    body:typeof body==='string'?body:JSON.stringify(body)});
}
test('API delegates once to shared service with public access and validated context',async t=>{
  let received;const post=await api(t,{service:async args=>{received=args;return {status:'ok',facts:[],evidence:[]};}});
  const r=await post({question:'MCA eligibility',context:{program:'mca'}});
  assert.equal(r.status,200);assert.equal(received.accessClass,'public');assert.equal(received.conversationContext.program,'mca');
  assert.equal(r.headers.get('cache-control'),'no-store');assert.ok(r.headers.get('x-request-id'));
});
test('API rejects malformed JSON, unexpected payloads, large bodies and non-JSON content before service calls',async t=>{
  let calls=0;const post=await api(t,{service:async()=>{calls++;return {status:'ok'};}});
  for(const [body,status,headers] of [['{',400],[{question:'x',accessClass:'restricted_pii'},400],
    [{question:'x',context:{program:{sql:'select'}}},400],[{question:'x'.repeat(9000)},413],
    ['question=x',415,{'Content-Type':'text/plain'}],['[]',400]]) {
    const r=await post(body,headers);assert.equal(r.status,status);assert.doesNotMatch(await r.text(),/stack|node_modules|SELECT|postgres/);
  }assert.equal(calls,0);
});
test('API rate limit cannot be bypassed by arbitrary forwarding headers',async t=>{
  const post=await api(t,{rateLimiter:createKnowledgeRateLimiter({limit:2}),service:async()=>({status:'ok'})});
  for(let i=0;i<3;i++) {
    const r=await post({question:'MCA eligibility'},{'Content-Type':'application/json','X-Forwarded-For':`10.1.1.${i}`});
    assert.equal(r.status,i<2?200:429);if(i===2)assert.ok(r.headers.get('retry-after'));
  }
});
test('API unexpected dependency error is safe and service_unavailable maps to HTTP 503',async t=>{
  let fail=true;const post=await api(t,{service:async()=>{if(fail)throw new Error('postgres://secret SELECT api_key');return {status:'service_unavailable'};}});
  let r=await post({question:'MCA eligibility'});assert.equal(r.status,503);assert.doesNotMatch(await r.text(),/postgres|secret|SELECT|api_key|stack/);
  fail=false;r=await post({question:'MCA eligibility'});assert.equal(r.status,503);assert.equal((await r.json()).status,'service_unavailable');
});
test('uploaded-document failure falls back to the central service and only reports unavailability when it cannot answer',async()=>{
  const failing={query:async()=>{throw Object.assign(new Error('limited'),{code:'KNOWLEDGE_MODEL_RATE_LIMITED'});}};
  const request={question:'MCA eligibility',conversationContext:{}};
  const answered=await queryWithUploads(request,{managed:failing,central:async()=>({status:'ok',canonicalAnswer:'Verified MCA eligibility.',facts:[],evidence:[]})});
  assert.equal(answered.status,'ok');assert.equal(answered.canonicalAnswer,'Verified MCA eligibility.');
  const missing=await queryWithUploads(request,{managed:failing,central:async()=>({status:'not_found',facts:[],evidence:[]})});
  assert.equal(missing.status,'service_unavailable');assert.deepEqual(missing.warnings,[{code:'KNOWLEDGE_MODEL_RATE_LIMITED'}]);
});
