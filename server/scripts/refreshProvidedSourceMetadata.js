import fs from 'node:fs/promises';
import dotenv from 'dotenv';
import {getKnowledgeDatabase} from '../db/knowledge.js';
import {metadataFor} from '../knowledge/rag/chunker.js';
dotenv.config({path:'server/.env',quiet:true});
const db=getKnowledgeDatabase();
const ids=['svpcet-user-college-info-2026-27','svpcet-user-knowledge-base-2026-27-md','svpcet-user-knowledge-base-2026-27-pdf'];
const chunks=await db.query('SELECT rc.chunk_id,rc.source_id,rc.normalized_text,rc.heading_hierarchy,rc.programme_ids,s.title FROM knowledge.rag_chunks rc JOIN knowledge.sources s USING(source_id) WHERE rc.is_active AND rc.source_id=ANY($1::text[])',[ids]);
const changes=[];
for(const c of chunks){
 const desired=metadataFor(c.normalized_text,{title:c.title},c.heading_hierarchy||[]).programmeIds;
 if(JSON.stringify([...c.programme_ids].sort())===JSON.stringify([...desired].sort()))continue;
 changes.push({chunkId:c.chunk_id,sourceId:c.source_id,from:c.programme_ids,to:desired,heading:c.heading_hierarchy?.at(-1)?.text});
 await db.query('UPDATE knowledge.rag_chunks SET programme_ids=$2::text[],metadata=metadata||$3::jsonb WHERE chunk_id=$1 AND is_active',
   [c.chunk_id,desired,JSON.stringify({programmeScopeVersion:'heading-programme-v1'})]);
}
if(changes.length||!(await fs.stat('artifacts/provided-source-metadata-refresh.json').catch(()=>null)))
 await fs.writeFile('artifacts/provided-source-metadata-refresh.json',JSON.stringify({checked:chunks.length,changed:changes.length,changes},null,2));
console.log(JSON.stringify({checked:chunks.length,changed:changes.length,changes},null,2));
