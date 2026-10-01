// Short-lived HTTP verification, not a new persistent development server.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import dotenv from 'dotenv';
dotenv.config({path:path.join(path.dirname(fileURLToPath(import.meta.url)),'..','.env'),quiet:true});
const {default:app}=await import('../app.js');
const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
const base=`http://127.0.0.1:${server.address().port}`;
const checks=[];
try {
  const health=await fetch(`${base}/api/health`);const h=await health.json();
  checks.push({name:'existing health endpoint and both databases',passed:health.status===200&&h.ok&&h.knowledge.status==='ok',
    http:health.status,operationalHealthy:h.ok,knowledgeStatus:h.knowledge.status});
  const r=await fetch(`${base}/api/knowledge/query`,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({question:'B.Tech first year OBC girls fee'})});
  const data=await r.json();checks.push({name:'mounted API -> central service -> real Neon -> exact fee',
    passed:r.status===200&&data.status==='ok'&&data.facts.some(f=>f.field==='full_fee'&&Number(f.value.amount)===20739),
    http:r.status,status:data.status,assertionIds:data.facts.map(f=>f.assertionId)});
  const oversized=await fetch(`${base}/api/knowledge/query`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question:'x'.repeat(9000)})});
  checks.push({name:'8KB parser runs before legacy 1MB parser',passed:oversized.status===413,http:oversized.status});
  const configuredUrl=process.env.KNOWLEDGE_DATABASE_URL;
  try {
    process.env.KNOWLEDGE_DATABASE_URL='';
    const failed=await fetch(`${base}/api/knowledge/query`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question:'MCA eligibility'})});
    const failedBody=await failed.json();
    checks.push({name:'knowledge database failure returns safe 503',passed:failed.status===503&&failedBody.status==='service_unavailable'
      &&!JSON.stringify(failedBody).match(/postgres|SELECT|password|stack|api.key/i),http:failed.status,status:failedBody.status});
    const degraded=await fetch(`${base}/api/health`);const d=await degraded.json();
    checks.push({name:'operational health remains backward-compatible during knowledge outage',passed:degraded.status===200&&d.ok&&d.degraded&&d.knowledge.status==='service_unavailable',
      http:degraded.status,operationalHealthy:d.ok,degraded:d.degraded});
  }finally{if(configuredUrl===undefined)delete process.env.KNOWLEDGE_DATABASE_URL;else process.env.KNOWLEDGE_DATABASE_URL=configuredUrl;}
} finally {server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
const report={ok:checks.every(c=>c.passed),checks};
const output=process.argv.find(a=>a.startsWith('--report='));if(output)await fs.writeFile(path.resolve(output.slice(9)),JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));if(!report.ok)process.exitCode=1;
