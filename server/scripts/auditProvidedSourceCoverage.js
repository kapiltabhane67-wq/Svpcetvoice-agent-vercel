import fs from 'node:fs/promises';
import path from 'node:path';
import dotenv from 'dotenv';
import {extractPdf} from '../knowledge/ingestion/extractPdf.js';
import {getKnowledgeDatabase} from '../db/knowledge.js';
dotenv.config({path:'server/.env',quiet:true});
const directory='C:/Users/Admin/Downloads/Kapil voice agent/knowledge-base';
const sources=[
 ['svpcet-user-college-info-2026-27','SVPCET_College_Information_2026-27_Verified.md'],
 ['svpcet-user-knowledge-base-2026-27-md','SVPCET_Knowledge_Base_2026-27_Verified.md'],
 ['svpcet-user-knowledge-base-2026-27-pdf','SVPCET_Knowledge_Base_2026-27_Verified.pdf']
];
const tokens=s=>(String(s).normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]);
const grams=s=>{const t=tokens(s);return t.slice(0,-3).map((_,i)=>t.slice(i,i+4).join(' '));};
const bag=items=>new Set(items.flatMap(grams));
const coverage=(text,index)=>{const g=grams(text);return g.length?g.filter(x=>index.has(x)).length/g.length:1;};
const db=getKnowledgeDatabase(),report=[];
const allChunks=await db.query('SELECT chunk_id,normalized_text FROM knowledge.rag_chunks WHERE is_active AND source_id=ANY($1::text[])',[sources.map(s=>s[0])]);
const combined=bag(allChunks.map(c=>c.normalized_text));
for(const [sourceId,file] of sources){
 const bytes=await fs.readFile(path.join(directory,file));
 const local=file.endsWith('.pdf')?await extractPdf(bytes,{ocrEnabled:false}):null;
 const localPages=local?local.pages.map(p=>p.normalizedText):[bytes.toString('utf8')];
 const documents=await db.query('SELECT to_jsonb(ed) AS document FROM knowledge.extracted_documents ed WHERE source_id=$1 AND is_active',[sourceId]);
 const pages=await db.query('SELECT page_number,normalized_text,extraction_status FROM knowledge.extracted_pages WHERE extracted_document_id=ANY(SELECT extracted_document_id FROM knowledge.extracted_documents WHERE source_id=$1 AND is_active) ORDER BY page_number',[sourceId]);
 const chunks=await db.query('SELECT chunk_id,page_start,page_end,section_label,normalized_text,chunk_text,programme_ids,topic_keys,is_active,public_retrieval,embedding_status,embedding_model,embedding_dimension FROM knowledge.rag_chunks WHERE source_id=$1 AND is_active ORDER BY page_start,chunk_id',[sourceId]);
 const extracted=bag(pages.map(p=>p.normalized_text)),indexed=bag(chunks.map(c=>c.normalized_text));
 const lines=localPages.flatMap((p,i)=>p.split('\n').filter(l=>tokens(l).length>=4&&!/^\|?[-:| ]+\|?$/.test(l)).map(text=>({page:i+1,text,extractedCoverage:coverage(text,extracted),chunkCoverage:coverage(text,indexed)})));
 const linked=await db.query("SELECT count(*)::int AS chunks,count(rce.embedding_cache_id)::int AS vector_links FROM knowledge.rag_chunks rc LEFT JOIN knowledge.rag_chunk_embeddings rce USING(chunk_id) WHERE rc.source_id=$1 AND rc.is_active",[sourceId]);
 console.log(JSON.stringify({file,checkedLines:lines.length,minLineRecall:Math.min(...lines.map(l=>l.chunkCoverage)),vectorLinks:linked[0]}));
 const row={sourceId,file,checkedLines:lines.length,minOwnLineRecall:Math.min(...lines.map(l=>l.chunkCoverage)),vectorLinks:linked[0],localExtraction:local?.statistics,documents:documents.map(x=>({status:x.document.extraction_status,totalPages:x.document.total_pages,failedPages:x.document.failed_pages,weakPages:x.document.weak_pages})),storedPages:pages.length,activeChunks:chunks.length,readyChunks:chunks.filter(c=>c.embedding_status==='ready'&&c.public_retrieval).length,models:[...new Set(chunks.map(c=>`${c.embedding_model}:${c.embedding_dimension}`))],extractionFourGramRecall:coverage(localPages.join('\n'),extracted),chunkFourGramRecall:coverage(localPages.join('\n'),indexed),combinedCorpusRecall:coverage(localPages.join('\n'),combined),linesNeedingReview:lines.filter(l=>l.extractedCoverage<1||l.chunkCoverage<1).map(l=>({...l,combinedCoverage:coverage(l.text,combined)})),sections:chunks.map(c=>({id:c.chunk_id,page:c.page_start,heading:c.section_label,programmes:c.programme_ids,topics:c.topic_keys})),phdFeeChunks:chunks.filter(c=>/ph\.?d.*fees/i.test(c.section_label||'')).map(c=>({id:c.chunk_id,text:c.chunk_text}))};
 report.push(row);console.log(JSON.stringify(row));
}
const typed=await db.query("SELECT programme_id,fact_type,count(*)::int FROM knowledge.public_typed_facts WHERE programme_id IN ('phd','mba','mca','bca','bba') GROUP BY programme_id,fact_type ORDER BY programme_id,fact_type");
const conflicts=await db.query("SELECT conflict_id,description,resolution_status FROM knowledge.source_conflicts WHERE topic_key='bba_entrance_documents'");
await fs.mkdir('artifacts',{recursive:true});await fs.writeFile('artifacts/provided-source-coverage.json',JSON.stringify({at:new Date().toISOString(),method:'Normalized consecutive four-token coverage; diagnostic similarity, not a semantic completeness proof.',sources:report,typed,conflicts},null,2));
