import fs from 'node:fs/promises';
import dotenv from 'dotenv';
import {getKnowledgeDatabase} from '../db/knowledge.js';
import {retrieveEvidence} from '../knowledge/rag/retriever.js';
dotenv.config({path:'server/.env',quiet:true});
const db=getKnowledgeDatabase(),sourceIds=['svpcet-user-college-info-2026-27','svpcet-user-knowledge-base-2026-27-md','svpcet-user-knowledge-base-2026-27-pdf'];
const sections=await db.query(`SELECT source_id,section_label,
 array_agg(CASE WHEN is_active THEN chunk_id ELSE metadata->>'consolidated_into_chunk_id' END) AS ids,
 MIN(CASE WHEN cardinality(programme_ids)=1 THEN programme_ids[1] END) AS programme
 FROM knowledge.rag_chunks WHERE (is_active OR metadata->>'consolidationMethod'='exact-heading-contained-v1')
 AND source_id=ANY($1::text[]) AND section_label IS NOT NULL GROUP BY source_id,section_label ORDER BY source_id,section_label`,[sourceIds]);
const results=[];
for(let i=0;i<sections.length;i+=3)await Promise.all(sections.slice(i,i+3).map(async section=>{
 const r=await retrieveEvidence(db,{query:section.section_label,normalizedEntities:{program:section.programme||null},academicYear:'2026-27',filters:{sourceIds:[section.source_id],topic:null},limit:5});
 const matched=(r.evidence||[]).some(e=>section.ids.includes(e.chunkId));
 const row={sourceId:section.source_id,heading:section.section_label,status:r.status,matched,retrieved:(r.evidence||[]).map(e=>({sourceId:e.sourceId,heading:e.heading,chunkId:e.chunkId})),warnings:r.warnings};
 results.push(row);console.log(JSON.stringify({heading:row.heading,matched,status:r.status}));
}));
await fs.writeFile('artifacts/provided-source-retrieval.json',JSON.stringify({at:new Date().toISOString(),method:'Hybrid retrieval of every distinct stored section heading; coverage diagnostic, not a guarantee for every possible natural-language question.',total:results.length,matched:results.filter(r=>r.matched).length,results},null,2));
if(results.some(r=>r.status==='service_unavailable'))process.exitCode=1;
