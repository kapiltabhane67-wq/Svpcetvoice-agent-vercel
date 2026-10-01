import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import dotenv from 'dotenv';
import {getKnowledgeDatabase} from '../db/knowledge.js';
import {createKnowledgeRepository} from '../knowledge/service/repository.js';
import {getKnowledgeConfig} from '../config/knowledge.js';
dotenv.config({path:path.join(path.dirname(fileURLToPath(import.meta.url)),'..','.env'),quiet:true});
const db=getKnowledgeDatabase();const repo=createKnowledgeRepository(db,getKnowledgeConfig());
const before=await repo.snapshot();
await db.query(`DO $probe$
DECLARE revision_before BIGINT; revision_after BIGINT;
BEGIN
  SELECT revision INTO revision_before FROM knowledge.service_revision WHERE singleton;
  BEGIN
    UPDATE knowledge.settings SET value=value||'_probe' WHERE key='embedding_model';
    SELECT revision INTO revision_after FROM knowledge.service_revision WHERE singleton;
    IF revision_after<=revision_before THEN RAISE EXCEPTION 'setting change did not invalidate revision'; END IF;
    revision_before:=revision_after;
    UPDATE knowledge.fact_assertions SET conflict_status='potential'
      WHERE fact_id=(SELECT fact_id FROM knowledge.public_typed_facts WHERE conflict_status='none' LIMIT 1);
    SELECT revision INTO revision_after FROM knowledge.service_revision WHERE singleton;
    IF revision_after<=revision_before THEN RAISE EXCEPTION 'fact change did not invalidate revision'; END IF;
    revision_before:=revision_after;
    UPDATE knowledge.source_conflicts SET description=description||' probe'
      WHERE conflict_id=(SELECT conflict_id FROM knowledge.source_conflicts WHERE public_safe LIMIT 1);
    SELECT revision INTO revision_after FROM knowledge.service_revision WHERE singleton;
    IF revision_after<=revision_before THEN RAISE EXCEPTION 'conflict change did not invalidate revision'; END IF;
    revision_before:=revision_after;
    UPDATE knowledge.sources SET title=title||' probe'
      WHERE source_id=(SELECT source_id FROM knowledge.sources WHERE access_class='public' LIMIT 1);
    SELECT revision INTO revision_after FROM knowledge.service_revision WHERE singleton;
    IF revision_after<=revision_before THEN RAISE EXCEPTION 'source change did not invalidate revision'; END IF;
    revision_before:=revision_after;
    UPDATE knowledge.rag_chunks SET section_label=COALESCE(section_label,'')||' probe'
      WHERE chunk_id=(SELECT chunk_id FROM knowledge.rag_chunks WHERE is_active LIMIT 1);
    SELECT revision INTO revision_after FROM knowledge.service_revision WHERE singleton;
    IF revision_after<=revision_before THEN RAISE EXCEPTION 'index change did not invalidate revision'; END IF;
    RAISE EXCEPTION USING ERRCODE='ZX008',MESSAGE='rollback successful probes';
  EXCEPTION WHEN SQLSTATE 'ZX008' THEN NULL; END;
END $probe$`);
const after=await repo.snapshot();
const accounting=(await db.query(`SELECT count(*)::int chunks,count(distinct c.content_hash_sha256)::int contents,
  count(distinct ce.embedding_cache_id)::int embeddings FROM knowledge.rag_chunks c
  JOIN knowledge.rag_chunk_embeddings ce USING(chunk_id) WHERE c.is_active`))[0];
const coverage=await db.query(`SELECT s.source_id,s.title,s.source_type,s.classification,
  (SELECT count(*)::int FROM knowledge.rag_chunks rc WHERE rc.source_id=s.source_id AND rc.is_active) chunks,
  (SELECT extraction_status FROM knowledge.extracted_documents ed WHERE ed.source_id=s.source_id
    ORDER BY is_active DESC,created_at DESC LIMIT 1) extraction_status
  FROM knowledge.sources s WHERE s.access_class='public' ORDER BY s.source_id`);
const excluded=coverage.filter(s=>!s.chunks).map(s=>({...s,reason:s.source_type==='official_linked_form'?'intentionally_non_knowledge_form':
  s.source_id.startsWith('svpcet-request-')?'unsupported_form_extraction_awaiting_manual_review':
    s.classification==='historical'?'historical_only_incomplete_extraction':'navigation_only_extraction_awaiting_manual_review'}));
const leaks=(await db.query(`SELECT count(*)::int count FROM knowledge.rag_chunks rc JOIN knowledge.sources s USING(source_id)
  WHERE rc.is_active AND (rc.access_class<>'public' OR s.access_class<>'public')`))[0].count;
const report={ok:before.generation===after.generation&&leaks===0,before,after,
  probes:{setting:true,fact:true,conflict:true,source:true,index:true,allChangesRolledBack:before.generation===after.generation},
  accounting,coverage:{registeredPublic:coverage.length,indexed:coverage.filter(s=>s.chunks>0).length,excluded},restrictedLeaks:leaks};
const output=process.argv.find(a=>a.startsWith('--report='));
if(output)await fs.writeFile(path.resolve(output.slice(9)),JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));if(!report.ok)process.exitCode=1;
