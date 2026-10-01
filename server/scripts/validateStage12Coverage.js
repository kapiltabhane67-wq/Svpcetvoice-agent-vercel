// Read-only acceptance snapshot. Does not ingest, promote facts, or change indexes.
import fs from 'node:fs/promises';
import dotenv from 'dotenv';
import { getKnowledgeDatabase } from '../db/knowledge.js';
import { queryKnowledge } from '../knowledge/service/queryKnowledge.js';
import { knowledgeDisplay } from '../../client/src/voice/browserKnowledge.js';
dotenv.config({path:'server/.env',quiet:true});
const db=getKnowledgeDatabase();
const report={createdAt:new Date().toISOString(),readOnly:true};
report.accounting=(await db.query(`SELECT
 (SELECT count(*)::int FROM knowledge.sources WHERE access_class='public') public_sources,
 (SELECT count(*)::int FROM knowledge.fact_assertions WHERE verification_status='verified') verified_assertions,
 (SELECT count(*)::int FROM knowledge.fact_evidence) evidence_links,
 (SELECT count(*)::int FROM knowledge.rag_chunks WHERE is_active) chunks,
 (SELECT count(DISTINCT content_hash_sha256)::int FROM knowledge.rag_chunks WHERE is_active) unique_contents,
 (SELECT count(DISTINCT embedding_cache_id)::int FROM knowledge.rag_chunk_embeddings JOIN knowledge.rag_chunks USING(chunk_id) WHERE is_active) embeddings`))[0];
report.settings=await db.query(`SELECT key,value FROM knowledge.settings WHERE key IN ('active_academic_year','embedding_model','embedding_dimension')`);
report.sources=await db.query(`SELECT s.source_id,s.title,s.source_type,s.classification,s.access_class,
 (SELECT count(*)::int FROM knowledge.rag_chunks c WHERE c.source_id=s.source_id AND c.is_active) chunks,
 (SELECT extraction_status FROM knowledge.extracted_documents d WHERE d.source_id=s.source_id ORDER BY is_active DESC,created_at DESC LIMIT 1) extraction_status
 FROM knowledge.sources s WHERE s.access_class='public' ORDER BY s.source_id`);
for(const s of report.sources) {
 s.coverage=s.chunks>0?(s.classification==='historical'?'HISTORICAL_ONLY':'READY'):
   s.extraction_status && s.extraction_status!=='succeeded'?'INGESTION_FAILED':'PARTIAL';
 s.note=s.chunks?'Index coverage only; not a guarantee of a complete answer':
   s.source_type==='official_linked_form'?'Intentionally non-knowledge form; manual workflow review':
   s.extraction_status==='succeeded'?'Extraction present but no active index; boilerplate/unsupported content requires review':
   'No complete active index; extraction/manual review required';
}
report.classifications=await db.query(`SELECT classification,access_class,count(*)::int FROM knowledge.sources GROUP BY classification,access_class`);
report.facts=await db.query(`SELECT fact_type,academic_year,record_status,count(*)::int FROM knowledge.public_typed_facts GROUP BY fact_type,academic_year,record_status ORDER BY fact_type,academic_year`);
report.integrity=(await db.query(`SELECT
 (SELECT count(*)::int FROM knowledge.rag_chunks c JOIN knowledge.sources s USING(source_id) WHERE c.is_active AND (c.access_class<>'public' OR s.access_class<>'public')) restricted_chunks,
 (SELECT count(*)::int FROM knowledge.fact_evidence e JOIN knowledge.source_versions v ON v.version_id=e.source_version_id JOIN knowledge.sources s USING(source_id) WHERE e.public_retrieval AND (s.access_class<>'public' OR e.access_class<>'public')) restricted_public_evidence,
 (SELECT count(*)::int FROM knowledge.fact_assertions f WHERE f.verification_status='verified' AND NOT EXISTS(SELECT 1 FROM knowledge.fact_evidence e WHERE e.fact_id=f.fact_id AND e.evidence_status='verified')) verified_without_evidence,
 (SELECT count(*)::int FROM knowledge.fact_evidence e LEFT JOIN knowledge.fact_assertions f USING(fact_id) LEFT JOIN knowledge.source_versions v ON v.version_id=e.source_version_id WHERE f.fact_id IS NULL OR v.version_id IS NULL) orphan_evidence`))[0];
report.supplemental=[];
for(const question of ['What is the institute DTE code?','What is the admissions contact phone number?','BTech first year required documents','What is the hostel fee?','What hostel facilities are available?','Explain PET pattern','Explain Ph.D. coursework','What happens in a progress seminar?','What is the current college bus route?','AI course','BTech programme duration']) {
 const r=await queryKnowledge({question});
 report.supplemental.push({question,response:r,browserText:knowledgeDisplay(r),usableAnswer:!!r.canonicalAnswer,
   coverage:({conflict:'CONFLICT',historical_only:'HISTORICAL_ONLY',restricted:'RESTRICTED',not_found:'MISSING',ok:r.canonicalAnswer?'READY':'PARTIAL'})[r.status]||'PARTIAL'});
 console.log(`[stage12] ${question}: ${r.status}; canonical=${!!r.canonicalAnswer}`);
}
let context={}; report.context=[];
for(const question of ['CSE intake','No, I meant IT','What is MCA eligibility?','Start over','What is eligibility?']) {
 const r=await queryKnowledge({question,conversationContext:context}); context=r.updatedContext;
 report.context.push({question,status:r.status,context,missing:r.missing,canonicalAnswer:r.canonicalAnswer});
}
await fs.writeFile('docs/stage-12-coverage.json',JSON.stringify(report,null,2));
console.log(JSON.stringify({accounting:report.accounting,integrity:report.integrity,excluded:report.sources.filter(s=>!s.chunks)}));
