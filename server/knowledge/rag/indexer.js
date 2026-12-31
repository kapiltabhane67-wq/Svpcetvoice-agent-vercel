import crypto from 'node:crypto';
import { getKnowledgeConfig } from '../../config/knowledge.js';
import { chunkExtractedSource, deduplicateChunks, RAG_CHUNKING_PIPELINE_VERSION, RAG_PREPROCESSING_VERSION } from './chunker.js';
import { generateLocalEmbedding, toPgVector } from './embeddingClient.js';
import {consolidateProvidedSources,PROVIDED_SOURCE_IDS} from './consolidateProvidedSources.js';

const rows = (result) => Array.isArray(result) ? result : (result?.rows || []);
const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
const stableId = (prefix, value) => `${prefix}_${sha256(value).slice(0, 32)}`;

async function loadEligibleSources(database, sourceIds = []) {
  const parameters = [];
  let sourceFilter = '';
  if (sourceIds.length) {
    parameters.push(sourceIds);
    sourceFilter = `AND s.source_id = ANY($${parameters.length}::text[])`;
  }
  const sources = rows(await database.query(`
    SELECT s.source_id, s.title, s.classification, s.access_class,
           sv.version_id, sv.academic_year, sv.final_url, ed.extracted_document_id,
           COALESCE((SELECT JSONB_AGG(JSONB_BUILD_OBJECT('scope_type',sa.scope_type,'scope_key',sa.scope_key,'rationale',sa.rationale))
             FROM knowledge.source_applicability sa
             WHERE sa.source_id=s.source_id AND (sa.version_id IS NULL OR sa.version_id=sv.version_id)), '[]'::jsonb) AS applicability,
           COALESCE((SELECT JSONB_AGG(TO_JSONB(sd)) FROM knowledge.source_discoveries sd
             WHERE sd.source_id=s.source_id AND (sd.version_id IS NULL OR sd.version_id=sv.version_id)),'[]'::jsonb) AS discoveries,
           COALESCE((SELECT JSONB_AGG(TO_JSONB(sr)) FROM knowledge.source_relationships sr
             WHERE sr.from_source_id=s.source_id OR sr.to_source_id=s.source_id),'[]'::jsonb) AS relationships
    FROM knowledge.sources s
    JOIN knowledge.source_versions sv ON sv.source_id=s.source_id AND sv.is_active
    JOIN knowledge.extracted_documents ed ON ed.source_id=s.source_id AND ed.version_id=sv.version_id AND ed.is_active
    WHERE s.active AND s.access_class='public'
      AND s.classification IN ('current','historical','reference')
      AND ed.extraction_status='succeeded' AND ed.failed_pages=0 AND ed.weak_pages=0
      ${sourceFilter}
    ORDER BY s.source_id`, parameters));
  return sources;
}

async function enablePublicCorpus(database, source) {
  await database.query("UPDATE knowledge.sources SET public_retrieval=TRUE,updated_at=NOW() WHERE source_id=$1 AND access_class='public'", [source.source_id]);
  await database.query("UPDATE knowledge.extracted_documents SET public_retrieval=TRUE WHERE extracted_document_id=$1 AND access_class='public' AND is_active", [source.extracted_document_id]);
  await database.query("UPDATE knowledge.extracted_pages SET public_retrieval=TRUE WHERE extracted_document_id=$1 AND access_class='public' AND extraction_status<>'unreadable'", [source.extracted_document_id]);
  await database.query("UPDATE knowledge.extracted_tables SET public_retrieval=TRUE WHERE extracted_document_id=$1 AND access_class='public'", [source.extracted_document_id]);
}

async function loadPages(database, source) {
  const pageRows = rows(await database.query(`
    SELECT ep.extracted_page_id,ep.page_number,ep.extraction_status,ep.normalized_text,ep.blocks,
           COALESCE((SELECT JSONB_AGG(JSONB_BUILD_OBJECT('heading_index',eh.heading_index,'heading_level',eh.heading_level,'heading_text',eh.heading_text) ORDER BY eh.heading_index)
             FROM knowledge.extracted_headings eh WHERE eh.extracted_document_id=ep.extracted_document_id AND eh.page_number=ep.page_number),'[]'::jsonb) AS headings,
           COALESCE((SELECT JSONB_AGG(JSONB_BUILD_OBJECT('extracted_table_id',et.extracted_table_id,'table_index',et.table_index,'row_count',et.row_count,'column_count',et.column_count,'markdown_text',et.markdown_text,'rows_json',et.rows_json,'extraction_method',et.extraction_method,'text_quality_score',et.text_quality_score) ORDER BY et.table_index)
             FROM knowledge.extracted_tables et WHERE et.extracted_document_id=ep.extracted_document_id AND et.page_number=ep.page_number),'[]'::jsonb) AS tables
    FROM knowledge.extracted_pages ep
    WHERE ep.extracted_document_id=$1 AND ep.extraction_status IN ('extracted','blank')
    ORDER BY ep.page_number`, [source.extracted_document_id]));
  return pageRows;
}

async function ensureVectorIndex(database, model, dimension) {
  if (!/^[a-z0-9._-]+$/i.test(model)) throw new Error('Embedding model is unsafe for index configuration.');
  const suffix = sha256(`${model}:${dimension}`).slice(0, 12);
  const vectorType = dimension > 2000 ? 'halfvec' : 'vector';
  await database.query(`CREATE INDEX IF NOT EXISTS rag_embedding_cache_hnsw_${suffix}
    ON knowledge.rag_embedding_cache USING hnsw ((embedding::${vectorType}(${dimension})) ${vectorType}_cosine_ops)
    WHERE embedding_model='${model}' AND embedding_dimension=${dimension}`);
  return `rag_embedding_cache_hnsw_${suffix}`;
}

async function getOrCreateEmbedding(database, chunk, config, options) {
  const existing = rows(await database.query(`SELECT embedding_cache_id FROM knowledge.rag_embedding_cache
    WHERE content_hash_sha256=$1 AND preprocessing_version=$2 AND embedding_model=$3 AND embedding_dimension=$4`,
  [chunk.contentHash, RAG_PREPROCESSING_VERSION, config.embeddingModel, config.embeddingDimension]))[0];
  if (existing) return { cacheId: existing.embedding_cache_id, reused: true };
  const generated = await generateLocalEmbedding({
    text: chunk.embeddingText,
    model: config.embeddingModel,
    dimension: config.embeddingDimension,
    apiKey: options.apiKey,
    forceGemini: Boolean(options.apiKey),
    
    fetchImpl: options.fetchImpl || fetch,
    task: 'document'
  });
  const cacheId = stableId('rag_embedding', `${chunk.contentHash}|${RAG_PREPROCESSING_VERSION}|${config.embeddingModel}|${config.embeddingDimension}`);
  await database.query(`INSERT INTO knowledge.rag_embedding_cache
    (embedding_cache_id,content_hash_sha256,preprocessing_version,embedding_model,embedding_dimension,embedding,metadata)
    VALUES ($1,$2,$3,$4,$5,$6::vector,$7::jsonb)
    ON CONFLICT (content_hash_sha256,preprocessing_version,embedding_model,embedding_dimension) DO NOTHING`,
  [cacheId, chunk.contentHash, RAG_PREPROCESSING_VERSION, config.embeddingModel,
    config.embeddingDimension, toPgVector(generated.values), JSON.stringify({ apiValidated: true, attempts: generated.attempt })]);
  const selected = rows(await database.query(`SELECT embedding_cache_id FROM knowledge.rag_embedding_cache
    WHERE content_hash_sha256=$1 AND preprocessing_version=$2 AND embedding_model=$3 AND embedding_dimension=$4`,
  [chunk.contentHash, RAG_PREPROCESSING_VERSION, config.embeddingModel, config.embeddingDimension]))[0];
  return { cacheId: selected.embedding_cache_id, reused: false };
}

async function persistChunk(database, runId, chunk, config) {
  await database.query(`INSERT INTO knowledge.rag_chunks
    (chunk_id,index_run_id,source_id,source_version_id,extracted_document_id,page_start,page_end,
     heading_hierarchy,section_label,topic_keys,programme_ids,branch_ids,route_ids,applies_to,
     academic_year,classification,access_class,public_retrieval,chunk_kind,chunk_text,normalized_text,
     content_hash_sha256,exact_tokens,chunking_pipeline_version,embedding_model,embedding_status,
     table_provenance,is_active,metadata,embedding_dimension)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,'public',FALSE,
      $17,$18,$19,$20,$21,$22,$23,'pending',$24::jsonb,FALSE,$25::jsonb,$26)
    ON CONFLICT (chunk_id) DO UPDATE SET index_run_id=EXCLUDED.index_run_id,
      heading_hierarchy=EXCLUDED.heading_hierarchy,section_label=EXCLUDED.section_label,
      topic_keys=EXCLUDED.topic_keys,programme_ids=EXCLUDED.programme_ids,branch_ids=EXCLUDED.branch_ids,
      route_ids=EXCLUDED.route_ids,applies_to=EXCLUDED.applies_to,chunk_text=EXCLUDED.chunk_text,
      normalized_text=EXCLUDED.normalized_text,exact_tokens=EXCLUDED.exact_tokens,metadata=knowledge.rag_chunks.metadata||EXCLUDED.metadata`,
  [chunk.chunkId, runId, chunk.sourceId, chunk.sourceVersionId, chunk.extractedDocumentId,
    chunk.pageStart, chunk.pageEnd, JSON.stringify(chunk.headingHierarchy), chunk.sectionLabel,
    chunk.topicKeys, chunk.programmeIds, chunk.branchIds, chunk.routeIds, JSON.stringify(chunk.appliesTo),
    chunk.academicYear, chunk.classification, chunk.chunkKind, chunk.chunkText, chunk.normalizedText,
    chunk.contentHash, chunk.exactTokens, RAG_CHUNKING_PIPELINE_VERSION, config.embeddingModel,
    JSON.stringify(chunk.tableProvenance), JSON.stringify(chunk.metadata),config.embeddingDimension]);
  const provenanceId = stableId('rag_provenance', `${chunk.chunkId}|${chunk.extractedPageId}|${chunk.tableProvenance?.extractedTableId || ''}`);
  await database.query(`INSERT INTO knowledge.rag_chunk_provenance
    (chunk_provenance_id,chunk_id,source_id,source_version_id,extracted_document_id,extracted_page_id,
     page_number,extracted_table_id,discovery_relationships,locator)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb)
    ON CONFLICT (chunk_provenance_id) DO UPDATE SET discovery_relationships=EXCLUDED.discovery_relationships,locator=EXCLUDED.locator`,
  [provenanceId, chunk.chunkId, chunk.sourceId, chunk.sourceVersionId, chunk.extractedDocumentId,
    chunk.extractedPageId, chunk.pageStart, chunk.tableProvenance?.extractedTableId || null,
    JSON.stringify({appliesTo:chunk.appliesTo,discoveries:chunk.discoveries,relationships:chunk.relationships}),
    JSON.stringify({ pageStart: chunk.pageStart, pageEnd: chunk.pageEnd, heading: chunk.headingHierarchy })]);
}

export async function indexRagCorpus(database, {
  env = process.env,
  sourceIds = [],
  apiKey = undefined,
  fetchImpl = fetch,
  onProgress = () => {}
} = {}) {
  const config = getKnowledgeConfig({ env });
  // Validate the requested output shape against the actual API, before DDL/indexing.
  await generateLocalEmbedding({text:'SVPCET public retrieval dimension validation',model:config.embeddingModel,
    dimension:config.embeddingDimension,apiKey,forceGemini:Boolean(apiKey),fetchImpl});
  const indexName = await ensureVectorIndex(database, config.embeddingModel, config.embeddingDimension);
  await database.query(`INSERT INTO knowledge.settings(key,value,updated_at) VALUES ('embedding_dimension',$1,NOW())
    ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=NOW()`, [String(config.embeddingDimension)]);
  const sources = await loadEligibleSources(database, sourceIds);
  const runId = `stage7_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  await database.query(`INSERT INTO knowledge.rag_index_runs
    (index_run_id,pipeline_version,preprocessing_version,embedding_model,embedding_dimension,source_count)
    VALUES ($1,$2,$3,$4,$5,$6)`, [runId, RAG_CHUNKING_PIPELINE_VERSION,
    RAG_PREPROCESSING_VERSION, config.embeddingModel, config.embeddingDimension, sources.length]);
  let chunksTotal = 0;
  let embedded = 0;
  let reused = 0;
  let failed = 0;
  const sourceResults = [];
  try {
    for (const source of sources) {
      await enablePublicCorpus(database, source);
      const pages = await loadPages(database, source);
      const extracted = chunkExtractedSource(source, pages);
      const chunks = deduplicateChunks(extracted).map((chunk) => ({...chunk,
        discoveries:source.discoveries,relationships:source.relationships,
        chunkId:stableId('rag_chunk',`${chunk.chunkId}|${config.embeddingModel}|${config.embeddingDimension}`)}));
      if (!chunks.length) {
        // v1/v2 indexed the known mobile menu as content. Retire only those
        // demonstrably unusable legacy snapshots, never a last-good v3 index.
        await database.query(`UPDATE knowledge.rag_chunks SET is_active=FALSE,public_retrieval=FALSE,deactivated_at=NOW(),
          metadata=metadata || '{"excludedReason":"legacy_navigation_only"}'::jsonb
          WHERE source_id=$1 AND is_active AND chunking_pipeline_version IN ('stage7-heading-v1','stage7-heading-v2')`,[source.source_id]);
        sourceResults.push({sourceId:source.source_id,pages:pages.length,chunks:0,activated:0,failures:0,
          excluded:true,warnings:[{reason:'no_searchable_body_after_boilerplate_removal'}]});
        onProgress(sourceResults.at(-1)); continue;
      }
      const active = rows(await database.query(`SELECT chunk_id FROM knowledge.rag_chunks copy
        WHERE source_id=$1 AND (is_active OR (metadata->>'consolidationMethod'='exact-heading-contained-v1'
          AND EXISTS(SELECT 1 FROM knowledge.rag_chunks canonical WHERE canonical.chunk_id=copy.metadata->>'consolidated_into_chunk_id'
            AND canonical.content_hash_sha256=copy.metadata->>'consolidated_into_content_hash'
            AND canonical.is_active AND canonical.public_retrieval)))
          AND embedding_status='ready' AND embedding_version=$2`,
      [source.source_id,`${config.embeddingModel}:${config.embeddingDimension}:${RAG_PREPROCESSING_VERSION}`]));
      const activeIds = new Set(active.map((row)=>row.chunk_id));
      if (chunks.length && !extracted.warnings.length && activeIds.size===chunks.length && chunks.every((chunk)=>activeIds.has(chunk.chunkId))) {
        chunksTotal+=chunks.length; reused+=chunks.length;
        sourceResults.push({sourceId:source.source_id,pages:pages.length,chunks:chunks.length,
          activated:0,failures:0,skipped:true,reason:'identical_active_index'});
        onProgress(sourceResults.at(-1)); continue;
      }
      let sourceFailed = 0;
      const processChunk = async (chunk) => {
        await persistChunk(database, runId, chunk, config);
        try {
          const embedding = await getOrCreateEmbedding(database, chunk, config, { apiKey, fetchImpl });
          if (embedding.reused) reused += 1;
          else embedded += 1;
          await database.query(`INSERT INTO knowledge.rag_chunk_embeddings
            (chunk_id,embedding_cache_id,content_hash_sha256) VALUES ($1,$2,$3)
            ON CONFLICT(chunk_id) DO UPDATE SET embedding_cache_id=EXCLUDED.embedding_cache_id,
              content_hash_sha256=EXCLUDED.content_hash_sha256,linked_at=NOW()`,
          [chunk.chunkId, embedding.cacheId, chunk.contentHash]);
          await database.query(`UPDATE knowledge.rag_chunks SET embedding_status='ready',embedding_version=$2,
            embedding_generated_at=NOW() WHERE chunk_id=$1`, [chunk.chunkId,
            `${config.embeddingModel}:${config.embeddingDimension}:${RAG_PREPROCESSING_VERSION}`]);
        } catch (error) {
          failed += 1;
          sourceFailed += 1;
          const failureId = stableId('rag_failure', `${runId}|${chunk.chunkId}|${Date.now()}`);
          await database.query(`INSERT INTO knowledge.rag_embedding_failures
            (failure_id,index_run_id,chunk_id,error_code,error_summary,retry_count,retryable)
            VALUES ($1,$2,$3,$4,$5,$6,$7)`, [failureId, runId, chunk.chunkId,
            error.code || 'EMBEDDING_FAILED', 'Embedding or index persistence failed; previous index retained.',
            Math.max(0,(error.attempt || 1)-1),error.retryable !== false]);
          await database.query("UPDATE knowledge.rag_chunks SET embedding_status='failed' WHERE chunk_id=$1", [chunk.chunkId]);
        }
      };
      for(let offset=0;offset<chunks.length;offset+=6) {
        await Promise.all(chunks.slice(offset,offset+6).map(processChunk));
      }
      chunksTotal += chunks.length;
      let activated = 0;
      if (chunks.length && !sourceFailed && !extracted.warnings.length) {
        activated = Number(rows(await database.query('SELECT knowledge.activate_rag_source_index($1,$2) AS count', [runId, source.source_id]))[0]?.count || 0);
        if(PROVIDED_SOURCE_IDS.includes(source.source_id))await consolidateProvidedSources(database);
      }
      sourceResults.push({ sourceId: source.source_id, pages: pages.length, chunks: chunks.length, activated,
        failures: sourceFailed, warnings:extracted.warnings });
      onProgress(sourceResults.at(-1));
    }
    const status = failed || sourceResults.some((s)=>s.warnings?.length)
      ? (embedded + reused ? 'partially_succeeded' : 'failed') : 'succeeded';
    await database.query(`UPDATE knowledge.rag_index_runs SET status=$2,chunk_count=$3,embedded_count=$4,
      reused_embedding_count=$5,failed_embedding_count=$6,completed_at=NOW(),metadata=$7::jsonb WHERE index_run_id=$1`,
    [runId, status, chunksTotal, embedded, reused, failed, JSON.stringify({ vectorIndex: indexName, sourceResults })]);
    return { runId, status, sources: sources.length, chunks: chunksTotal, newlyEmbedded: embedded,
      reusedEmbeddings: reused, failedEmbeddings: failed, model: config.embeddingModel,
      dimension: config.embeddingDimension, vectorIndex: indexName, sourceResults };
  } catch (error) {
    await database.query("UPDATE knowledge.rag_index_runs SET status='failed',completed_at=NOW(),metadata=$2::jsonb WHERE index_run_id=$1",
      [runId, JSON.stringify({ errorCode: error.code || 'INDEXING_FAILED' })]);
    throw error;
  }
}

