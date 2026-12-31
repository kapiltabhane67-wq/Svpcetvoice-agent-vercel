export const PROVIDED_SOURCE_IDS=['svpcet-user-college-info-2026-27','svpcet-user-knowledge-base-2026-27-md','svpcet-user-knowledge-base-2026-27-pdf'];
export function comparablePassage(text){
 return String(text).normalize('NFKC').toLowerCase().split(/\r?\n/)
  .map(line=>line.replace(/^\s*(?:[-•]|\d+[.)])(?:\s+|$)/,''))
  .join(' ').replace(/\s+/g,' ').trim();
}
export function consolidationTarget(copy,candidates){
 const body=comparablePassage(copy.chunk_text);
 if(body.length<40)return null;
 return candidates.find(c=>c.source_id.endsWith('-md')&&c.academic_year===copy.academic_year
  &&c.classification===copy.classification&&comparablePassage(c.section_label)===comparablePassage(copy.section_label)
  &&(copy.programme_ids||[]).every(p=>(c.programme_ids||[]).includes(p))
  &&comparablePassage(c.chunk_text).includes(body))||null;
}
export async function consolidateProvidedSources(database,{dryRun=false}={}){
 // Restore the original if its canonical replacement changes or is retired.
 // The original source/version must still be current and publicly accessible.
 const stale=await database.query(`SELECT copy.chunk_id FROM knowledge.rag_chunks copy
  JOIN knowledge.sources s USING(source_id)
  JOIN knowledge.extracted_documents ed USING(extracted_document_id)
  JOIN knowledge.source_versions sv ON sv.version_id=copy.source_version_id
  WHERE copy.source_id=ANY($1::text[]) AND NOT copy.is_active
    AND copy.metadata->>'consolidationMethod'='exact-heading-contained-v1'
    AND copy.embedding_status='ready' AND s.active AND s.public_retrieval AND s.access_class='public'
    AND ed.is_active AND ed.extraction_status='succeeded' AND sv.is_active
    AND NOT EXISTS(SELECT 1 FROM knowledge.rag_chunks canonical
      WHERE canonical.chunk_id=copy.metadata->>'consolidated_into_chunk_id'
        AND canonical.content_hash_sha256=copy.metadata->>'consolidated_into_content_hash'
        AND canonical.is_active AND canonical.public_retrieval)`,[PROVIDED_SOURCE_IDS]);
 if(!dryRun&&stale.length)await database.query(`UPDATE knowledge.rag_chunks SET is_active=TRUE,public_retrieval=TRUE,
   deactivated_at=NULL,metadata=metadata-'consolidationMethod'-'consolidated_into_chunk_id'-'consolidated_into_content_hash'
   WHERE chunk_id=ANY($1::text[])`,[stale.map(r=>r.chunk_id)]);
 const chunks=await database.query(`SELECT rc.chunk_id,rc.source_id,rc.chunk_text,rc.section_label,rc.programme_ids,
  rc.academic_year,rc.classification,rc.content_hash_sha256 FROM knowledge.rag_chunks rc
  JOIN knowledge.sources s USING(source_id)
  JOIN knowledge.extracted_documents ed USING(extracted_document_id)
  WHERE rc.source_id=ANY($1::text[]) AND rc.is_active AND rc.public_retrieval AND rc.embedding_status='ready'
    AND s.active AND s.public_retrieval AND s.access_class='public' AND ed.is_active AND ed.extraction_status='succeeded'`,[PROVIDED_SOURCE_IDS]);
 const changes=[];
 for(const copy of chunks.filter(c=>c.source_id.endsWith('-pdf'))){
  const target=consolidationTarget(copy,chunks);if(!target)continue;
  if(!dryRun)await database.query(`UPDATE knowledge.rag_chunks SET is_active=FALSE,public_retrieval=FALSE,
   deactivated_at=NOW(),metadata=metadata||$2::jsonb WHERE chunk_id=$1 AND is_active
   AND EXISTS(SELECT 1 FROM knowledge.rag_chunks canonical WHERE canonical.chunk_id=$3 AND canonical.is_active
     AND canonical.public_retrieval AND canonical.content_hash_sha256=$4)`,
   [copy.chunk_id,JSON.stringify({consolidationMethod:'exact-heading-contained-v1',consolidated_into_chunk_id:target.chunk_id,
    consolidated_into_content_hash:target.content_hash_sha256}),target.chunk_id,target.content_hash_sha256]);
  changes.push({copy:copy.chunk_id,canonical:target.chunk_id,heading:copy.section_label});
 }
 return {checked:chunks.length,consolidated:changes.length,restored:stale.length,dryRun,changes};
}
