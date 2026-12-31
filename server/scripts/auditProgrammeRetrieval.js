import fs from 'node:fs/promises';
import dotenv from 'dotenv';
dotenv.config({path:'server/.env',quiet:true});
const local=process.argv.includes('--local');
const {queryKnowledge}=local?await import('../knowledge/service/queryKnowledge.js'):{};

const origin=process.env.AUDIT_ORIGIN||'https://svpcetvoice-agent-vercel.vercel.app';
const results=[];
const smoke=process.argv.includes('--smoke');
async function query(question,context={}) {
  const start=Date.now();
  // Respect the public endpoint's limits while auditing real conversations.
  if(!local)await new Promise(resolve=>setTimeout(resolve,2200));
  let response;
  if(!local)for(let attempt=0;attempt<3;attempt++){
    response=await fetch(`${origin}/api/knowledge/query`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({question,context}),signal:AbortSignal.timeout(30000)});
    if(response.status!==429)break;
    await response.text();
    await new Promise(resolve=>setTimeout(resolve,Math.min(60000,Math.max(1000,Number(response.headers.get('retry-after')||60)*1000))));
  }
  const r=local?await queryKnowledge({question,conversationContext:context}):await response.json();
  if(response&&!response.ok)throw new Error(`Audit request failed: HTTP ${response.status}`);
  const row={question,http:response?.status||200,status:r.status,intent:r.intent,context:r.updatedContext,missing:r.missing,answer:r.canonicalAnswer,narrative:r.narrativeAnswer?.text,sources:[...new Set((r.evidence||[]).map(e=>e.sourceId))],factProgrammes:[...new Set((r.facts||[]).map(f=>f.program))],warnings:r.warnings,ms:Date.now()-start};
  results.push(row);
  console.log(JSON.stringify({q:question,status:r.status,program:r.updatedContext?.program,route:r.updatedContext?.admissionRoute,sources:row.sources}));
  return r;
}
const programmes=smoke?['M.Tech','PhD']:['B.Tech first year','B.Tech Direct Second Year','M.Tech','MBA','MCA','BBA','BCA','PhD','B.Voc'];
for(const programme of programmes) {
  await query(`What documents are required for ${programme} admission?`);
  if(!smoke){await query(`${programme} admission ke liye kaunse documents chahiye?`);
  await query(`${programme} eligibility`);}
}
for(const language of smoke?['hinglish']:['english','hinglish']) {
  let context={};
  const turns=language==='english'?['B.Tech documents','First year','What about Direct Second Year documents?','Actually I meant MCA documents','What is eligibility?','Now MBA documents','Now BCA documents','Tell me about hostel facilities','And the documents?']:
    ['BTech ke documents batao','first year','ab direct second year ke documents batao','nahi MCA ke documents chahiye','iski eligibility kya hai','ab MBA ke documents','ab BCA ke documents','hostel facilities batao','documents pe hi focus'];
  const expected=['btech','btech','btech','mca','mca','mba','bca','bca','bca'];
  for(const [i,q] of turns.entries()){const r=await query(q,context);context=r.updatedContext||context;
    if(context.program!==expected[i]||(i>=3&&context.admissionRoute!==null))throw new Error(`Context failed for ${q}`);
  }
}
await fs.mkdir('artifacts',{recursive:true});
await fs.writeFile(`artifacts/programme-retrieval-${smoke?'live-smoke':'audit'}.json`,JSON.stringify({origin:local?'local service with configured database':origin,at:new Date().toISOString(),results},null,2));
console.log(JSON.stringify({completed:results.length,origin,report:`artifacts/programme-retrieval-${smoke?'live-smoke':'audit'}.json`}));
