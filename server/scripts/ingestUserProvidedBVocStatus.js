import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { getKnowledgeDatabase } from '../db/knowledge.js';
import { extractHtml } from '../knowledge/ingestion/extractHtml.js';
import { persistExtraction, startIngestionRun } from '../knowledge/ingestion/persistExtraction.js';
import { indexRagCorpus } from '../knowledge/rag/indexer.js';
import { queryKnowledge } from '../knowledge/service/queryKnowledge.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
dotenv.config({ path: path.join(root, 'server', '.env'), quiet: true });

const sourceId = 'svpcet-user-bvoc-programme-status';
const title = 'SVPCET B.Voc Programme Status (user-provided)';
const canonicalUri = 'user-provided://svpcet/bvoc-final-intake-2025';
const pipelineVersion = 'user-provided-markdown-html-v1';
const sourcePath = path.join(root, 'knowledge-base', 'SVPCET_BVoc_Programme_Status_User_Provided.md');
const htmlEscape = (value) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const markdown = await fs.readFile(sourcePath, 'utf8');
const htmlBody = markdown.split(/\r?\n/).map((line) => {
  const heading = line.match(/^(#{1,6})\s+(.+)$/);
  if (heading) return `<h${heading[1].length}>${htmlEscape(heading[2])}</h${heading[1].length}>`;
  if (!line.trim()) return '';
  return `<p>${htmlEscape(line.replace(/^[-*]\s+/, ''))}</p>`;
}).join('\n');
const bytes = Buffer.from(`<!doctype html><html lang="en"><head><title>${htmlEscape(title)}</title></head><body><main>${htmlBody}</main></body></html>`);
const hash = crypto.createHash('sha256').update(bytes).digest('hex');
const versionId = `${sourceId}:${hash.slice(0, 24)}`;
const runId = `ingest_${crypto.randomUUID()}`;
const database = getKnowledgeDatabase();
const userProvenance = {
  assertedBy: 'user',
  provenanceNote: 'The user explicitly confirmed this programme status in conversation; it is not attributed to a published college document.',
  statementScope: 'future_new_admissions_only'
};

await database.query(`
  INSERT INTO knowledge.sources
    (source_id, canonical_uri, title, source_type, authority_group, access_class, public_retrieval, active, classification)
  VALUES ($1,$2,$3,'user_provided_markdown','user_provided_verified','public',FALSE,TRUE,'current')
  ON CONFLICT (source_id) DO UPDATE SET
    canonical_uri=EXCLUDED.canonical_uri, title=EXCLUDED.title, source_type=EXCLUDED.source_type,
    authority_group=EXCLUDED.authority_group, access_class='public', active=TRUE,
    classification='current', updated_at=NOW()`,
[sourceId, canonicalUri, title]);

await database.query(`
  INSERT INTO knowledge.content_objects (content_hash_sha256,mime_type,byte_length,metadata)
  VALUES ($1,'text/html',$2,$3::jsonb)
  ON CONFLICT (content_hash_sha256) DO UPDATE SET
    mime_type=EXCLUDED.mime_type, byte_length=EXCLUDED.byte_length,
    metadata=knowledge.content_objects.metadata || EXCLUDED.metadata`,
[hash, bytes.length, JSON.stringify(userProvenance)]);

await database.query(`
  INSERT INTO knowledge.source_versions
    (version_id,source_id,version_key,content_hash_sha256,academic_year,status,original_url,final_url,file_name,mime_type,is_active,metadata)
  VALUES ($1,$2,$3,$4,NULL,'current',$5,$5,$6,'text/html',FALSE,$7::jsonb)
  ON CONFLICT (source_id,content_hash_sha256) DO UPDATE SET
    status='current', original_url=EXCLUDED.original_url, final_url=EXCLUDED.final_url,
    file_name=EXCLUDED.file_name, mime_type='text/html', metadata=knowledge.source_versions.metadata || EXCLUDED.metadata`,
[versionId, sourceId, hash.slice(0, 16), hash, canonicalUri, path.basename(sourcePath), JSON.stringify(userProvenance)]);

const existing = await database.query(`
  SELECT ed.extracted_document_id, ed.is_active, ed.extraction_status
  FROM knowledge.extracted_documents ed
  JOIN knowledge.source_versions sv ON sv.version_id=ed.version_id
  WHERE ed.source_id=$1 AND sv.content_hash_sha256=$2 AND ed.pipeline_version=$3
    AND ed.extraction_status='succeeded'
  ORDER BY ed.is_active DESC, ed.created_at DESC LIMIT 1`,
[sourceId, hash, pipelineVersion]);

let extractedDocumentId = existing?.[0]?.extracted_document_id;
if (!existing?.[0]?.is_active) {
  const record = {
    source_id: sourceId,
    version_id: versionId,
    title,
    file_name: path.basename(sourcePath),
    source_date: null,
    version_status: 'current',
    original_url: canonicalUri,
    access_class: 'public',
    public_retrieval: false,
    classification: 'current'
  };
  await startIngestionRun(database, record, { ingestionRunId: runId, pipelineVersion });
  const extraction = extractHtml(bytes, { finalUrl: canonicalUri });
  const acquisition = {
    requestedUrl: canonicalUri,
    finalUrl: canonicalUri,
    contentHash: hash,
    contentType: 'text/html',
    byteLength: bytes.length
  };
  const persisted = await persistExtraction(database, record, acquisition, extraction, {
    ingestionRunId: runId,
    pipelineVersion
  });
  extractedDocumentId = persisted.extractedDocumentId;
}

const indexed = await indexRagCorpus(database, {
  sourceIds: [sourceId],
  onProgress: (progress) => console.error(`[rag] ${progress.sourceId}: ${progress.chunks} chunks, ${progress.failures} failures`)
});
const stored = await database.query(`
  SELECT COUNT(*)::int AS chunks,
         COUNT(*) FILTER (WHERE embedding_status='ready')::int AS embedded_chunks,
         COUNT(*) FILTER (WHERE is_active AND public_retrieval)::int AS retrievable_chunks
  FROM knowledge.rag_chunks WHERE source_id=$1 AND source_version_id=$2`, [sourceId, versionId]);
const retrievalChecks = [];
for (const question of [
  'Is B.Voc still accepting new admissions?',
  'What is the status of B.Voc admissions after 2025?'
]) {
  const response = await queryKnowledge({ question });
  retrievalChecks.push({
    question,
    status: response.status,
    answer: response.narrativeAnswer || response.canonicalAnswer,
    citedSourceIds: [...new Set(response.evidence.map((evidence) => evidence.sourceId))],
    citedSourceTitles: [...new Set(response.evidence.map((evidence) => evidence.sourceTitle))],
    citedThisSource: response.evidence.some((evidence) => evidence.sourceId === sourceId),
    endsWithPastTenseClosure: response.narrativeAnswer?.text.trim().endsWith(
      'After the 2025 intake, the college stopped accepting new B.Voc students.'
    ) || false
  });
}
const documentsQuestion = 'What documents are required for B.Voc admission?';
const documentsResponse = await queryKnowledge({ question: documentsQuestion });
retrievalChecks.push({
  question: documentsQuestion,
  status: documentsResponse.status,
  answer: documentsResponse.canonicalAnswer,
  citedSourceIds: [...new Set(documentsResponse.evidence.map((evidence) => evidence.sourceId))],
  citedSourceTitles: [...new Set(documentsResponse.evidence.map((evidence) => evidence.sourceTitle))],
  citedThisSource: documentsResponse.evidence.some((evidence) => evidence.sourceId === sourceId),
  onlyThisSource: documentsResponse.evidence.length > 0 && documentsResponse.evidence.every((evidence) => evidence.sourceId === sourceId),
  refusesUnverifiedChecklist: /don't have a verified B\.Voc-specific document checklist/i.test(documentsResponse.canonicalAnswer || ''),
  refusesBtechSubstitution: /won't present the Direct Second Year B\.Tech diploma documents/i.test(documentsResponse.canonicalAnswer || '')
});

console.log(JSON.stringify({
  sourceId,
  title,
  provenance: userProvenance,
  sourcePath: path.relative(root, sourcePath),
  extractedDocumentId,
  indexed,
  stored: stored?.[0] || null,
  retrievalChecks
}, null, 2));

if (indexed.status !== 'succeeded' || !stored?.[0]?.retrievable_chunks
  || retrievalChecks.slice(0, 2).some((check) => !check.citedThisSource || !check.endsWithPastTenseClosure)
  || !retrievalChecks[2]?.citedThisSource || !retrievalChecks[2]?.onlyThisSource
  || !retrievalChecks[2]?.refusesUnverifiedChecklist || !retrievalChecks[2]?.refusesBtechSubstitution) process.exitCode = 1;
