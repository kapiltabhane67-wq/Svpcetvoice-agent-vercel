import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import dotenv from 'dotenv';
import {getKnowledgeDatabase} from '../db/knowledge.js';
import {extractVerifiedFacts} from '../knowledge/facts/stage6Extractor.js';

dotenv.config({path:path.join(path.dirname(fileURLToPath(import.meta.url)),'../.env'),quiet:true});
const db=getKnowledgeDatabase();
const snapshot=async()=>({
  counts:(await db.query(`SELECT (SELECT count(*)::int FROM knowledge.fact_assertions WHERE verification_status='verified') facts,
    count(*)::int evidence, count(DISTINCT (fact_id,source_version_id,page_number,evidence_hash))::int logical_evidence
    FROM knowledge.fact_evidence`))[0],
  links:await db.query(`SELECT fe.fact_evidence_id,fe.fact_id,fs.programme_id,fs.branch_id,fs.field_key,
    fe.source_version_id,s.source_id,fe.page_number,fe.evidence_role,fe.evidence_hash,
    fe.access_class,fe.public_retrieval,fe.created_at,s.access_class source_access
    FROM knowledge.fact_evidence fe JOIN knowledge.fact_assertions fa USING(fact_id)
    JOIN knowledge.fact_scopes fs USING(fact_scope_id) JOIN knowledge.source_versions sv ON sv.version_id=fe.source_version_id
    JOIN knowledge.sources s ON s.source_id=sv.source_id ORDER BY fe.fact_evidence_id`)
});
const before=await snapshot();
const candidates=await db.query(`SELECT candidate_id,source_id,source_version_id,promoted_fact_id,typed_payload,created_at,updated_at
  FROM knowledge.fact_extraction_candidates WHERE fact_type='sanctioned_intake' ORDER BY created_at,candidate_id`);
const runs=await db.query(`SELECT extraction_run_id,pipeline_version,started_at,completed_at,verified_count
  FROM knowledge.fact_extraction_runs ORDER BY started_at`);
const duplicateLogical=await db.query(`SELECT fact_id,source_version_id,page_number,evidence_hash,count(*)::int count
  FROM knowledge.fact_evidence GROUP BY 1,2,3,4 HAVING count(*)>1`);
const restricted=before.links.filter(e=>e.access_class!=='public'||e.source_access!=='public');
const report={stage:9,createdAt:new Date().toISOString(),before,candidates,runs,duplicateLogical,restricted,repeats:[]};
if(process.argv.includes('--repeat')) {
  // Before any rerun, execute the extractor against a SELECT-only adapter.
  // Every fact must take its existing-evidence reuse path. No real write is made here.
  const preflight=await extractVerifiedFacts({query:(sql,params)=>/^\s*SELECT\b/i.test(sql)?db.query(sql,params):Promise.resolve([])});
  const nonReused=preflight.outcomes.filter(o=>o.status==='verified'&&!o.reused);
  if(nonReused.length||preflight.counts.verified!==416||duplicateLogical.length||restricted.length)
    throw new Error('Evidence reuse preflight failed; real extraction was not run.');
  for(let attempt=1;attempt<=2;attempt++) {
    const result=await extractVerifiedFacts(db);
    const after=await snapshot();
    const identity=e=>JSON.stringify(e.links.map(({created_at,...link})=>link));
    report.repeats.push({attempt,runId:result.runId,verified:result.counts.verified,
      reused:result.outcomes.filter(o=>o.reused).length,counts:after.counts,
      unchanged:identity(before)===identity(after)});
    console.error(JSON.stringify(report.repeats.at(-1)));
  }
}
report.ok=before.counts.facts===416&&before.counts.evidence===444&&duplicateLogical.length===0&&restricted.length===0
  &&report.repeats.every(r=>r.unchanged&&r.reused===416);
const output=process.argv.find(a=>a.startsWith('--report='));
if(output)await fs.writeFile(path.resolve(output.slice(9)),JSON.stringify(report,null,2));
console.log(JSON.stringify({ok:report.ok,counts:before.counts,intakeCandidates:candidates,repeats:report.repeats},null,2));
if(!report.ok)process.exitCode=1;
