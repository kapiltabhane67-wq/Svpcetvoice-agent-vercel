import path from 'node:path';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { getKnowledgeDatabase } from '../db/knowledge.js';
import { indexRagCorpus } from '../knowledge/rag/indexer.js';

dotenv.config({path:path.join(path.dirname(fileURLToPath(import.meta.url)),'..','.env')});
const database=getKnowledgeDatabase();
async function snapshot(){
  return (await database.query(`SELECT
    (SELECT COUNT(*)::int FROM knowledge.rag_chunks) AS chunks,
    (SELECT COUNT(*)::int FROM knowledge.rag_chunks WHERE is_active) AS active_chunks,
    (SELECT COUNT(*)::int FROM knowledge.rag_embedding_cache) AS embeddings,
    (SELECT COUNT(*)::int FROM knowledge.rag_chunk_provenance) AS provenance_links,
    (SELECT MD5(STRING_AGG(chunk_id,',' ORDER BY chunk_id)) FROM knowledge.rag_chunks WHERE is_active) AS active_identity,
    (SELECT value FROM knowledge.settings WHERE key='rag_generation') AS generation`))[0];
}
const before=await snapshot();
const result=await indexRagCorpus(database,{onProgress:p=>console.error(`[idempotency] ${p.sourceId}: ${p.skipped?'unchanged':p.excluded?'excluded':p.activated}`)});
const after=await snapshot();
assert.deepEqual(after,before,'Unchanged indexing must not alter chunks, embeddings, provenance, active identity or cache generation');
assert.equal(result.newlyEmbedded,0);
assert.equal(result.failedEmbeddings,0);
assert.ok(result.sourceResults.every(s=>s.skipped||s.excluded));
const report={ok:true,before,after,indexRun:result};
const reportArg=process.argv.find(a=>a.startsWith('--report='));
if(reportArg)await fs.writeFile(path.resolve(reportArg.slice(9)),JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));
