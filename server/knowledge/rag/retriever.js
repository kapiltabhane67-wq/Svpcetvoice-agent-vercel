import { getKnowledgeConfig, isValidAcademicYear } from '../../config/knowledge.js';
import { normalizeText, tokenize } from '../normalization/text.js';
import { generateLocalEmbedding, toPgVector } from './embeddingClient.js';
import { canonicalBranch } from './chunker.js';

const rows = (result) => Array.isArray(result) ? result : (result?.rows || []);
const RRF_K = 60;
const QUERY_FILLERS = new Set(['a','an','the','please','explain','tell','me','about','what','are','is','does','do','how','can','i','we','you','and','of','for','to','in','ka','ki','ke','kya','hai','hain','batao','bataiye','mujhe','available']);
const significantTokens = (query) => [...new Set(tokenize(query).filter((t)=>t.length>1&&!QUERY_FILLERS.has(t)))];

function buildFilterClause({ academicYear, normalizedEntities = {}, filters = {}, historical = false }) {
  const clauses = ["rc.is_active", "rc.public_retrieval", "rc.access_class='public'", "rc.embedding_status='ready'",
    "EXISTS(SELECT 1 FROM knowledge.sources rs WHERE rs.source_id=rc.source_id AND rs.active AND rs.public_retrieval AND rs.access_class='public')",
    "EXISTS(SELECT 1 FROM knowledge.extracted_documents rd WHERE rd.extracted_document_id=rc.extracted_document_id AND rd.access_class='public' AND rd.extraction_status='succeeded')"];
  const params = [];
  const add = (clause, value) => { params.push(value); clauses.push(clause.replace('?', `$${params.length}`)); };
  if (!historical) clauses.push("rc.classification <> 'historical'");
  if (academicYear) add('(rc.academic_year IS NULL OR rc.academic_year=?)', academicYear);
  const programme = filters.programme || normalizedEntities.program || normalizedEntities.programme;
  const branch = filters.branch || normalizedEntities.branch;
  const route = filters.admissionRoute || filters.route || normalizedEntities.admissionRoute;
  const topic = filters.topic;
  if (programme) add('(cardinality(rc.programme_ids)=0 OR ? = ANY(rc.programme_ids))', programme);
  if(filters.documentChecklist&&programme){
    add('? = ANY(rc.programme_ids)',programme);
    clauses.push("rc.normalized_text ~* '(documents? (required|enclosed)|required documents|documents[[:space:]]*:)' ");
  }
  if (branch) add('(cardinality(rc.branch_ids)=0 OR ? = ANY(rc.branch_ids))', canonicalBranch(branch));
  if (route) add('(cardinality(rc.route_ids)=0 OR ? = ANY(rc.route_ids))', route);
  if (topic) add('(cardinality(rc.topic_keys)=0 OR ? = ANY(rc.topic_keys))', topic);
  if (filters.sourceIds?.length) {
    params.push(filters.sourceIds);const ref=`$${params.length}`;
    clauses.push(`(rc.source_id=ANY(${ref}::text[]) OR EXISTS(
      SELECT 1 FROM knowledge.rag_chunks alias
      JOIN knowledge.sources als ON als.source_id=alias.source_id
      JOIN knowledge.extracted_documents ald ON ald.extracted_document_id=alias.extracted_document_id
      WHERE alias.source_id=ANY(${ref}::text[]) AND alias.metadata->>'consolidationMethod'='exact-heading-contained-v1'
        AND alias.metadata->>'consolidated_into_chunk_id'=rc.chunk_id
        AND alias.metadata->>'consolidated_into_content_hash'=rc.content_hash_sha256
        AND als.active AND als.public_retrieval AND als.access_class='public'
        AND ald.is_active AND ald.access_class='public' AND ald.extraction_status='succeeded'))`);
  }
  if (filters.classification) add('rc.classification=?', filters.classification);
  return { sql: clauses.join(' AND '), params };
}

function addRank(map, candidates, route) {
  candidates.forEach((candidate, index) => {
    const current = map.get(candidate.chunk_id) || { ...candidate, ranks: {}, fusion: 0 };
    current.ranks[route] = index + 1;
    current.fusion += 1 / (RRF_K + index + 1);
    if (candidate.lexical_score != null) current.lexical_score = Number(candidate.lexical_score);
    if (candidate.semantic_score != null) current.semantic_score = Number(candidate.semantic_score);
    if (candidate.exact_score != null) current.exact_score = Number(candidate.exact_score);
    map.set(candidate.chunk_id, current);
  });
}

export function rankCandidates(candidates,{year,historical=false}) {
  const tier=(c)=>historical ? (c.academic_year===year?0:1)
    : c.classification==='historical'?2:c.classification==='current'?0:1;
  return [...candidates].sort((a,b)=>tier(a)-tier(b)
    || Number(a.authority_priority ?? 999)-Number(b.authority_priority ?? 999)
    || b.fusion-a.fusion || a.chunk_id.localeCompare(b.chunk_id));
}

function overlap(left, right) {
  // Near-duplicate collapse must not hide numerically different assertions.
  if (JSON.stringify(left.match(/\d+(?:[.,]\d+)*/g))!==JSON.stringify(right.match(/\d+(?:[.,]\d+)*/g))) return 0;
  const a = new Set(tokenize(left));
  const b = new Set(tokenize(right));
  if (!a.size || !b.size) return 0;
  const intersection = [...a].filter((token) => b.has(token)).length;
  return intersection / Math.min(a.size, b.size);
}

export function distinctTop(candidates, limit) {
  const selected = [];
  for (const candidate of candidates) {
    const duplicate = selected.find((item) => item.content_hash_sha256 === candidate.content_hash_sha256
      || overlap(item.normalized_text, candidate.normalized_text) > 0.82);
    if (duplicate) {
      duplicate.mergedHashes.push(candidate.content_hash_sha256);
      duplicate.conflicts = [...new Map([...(duplicate.conflicts || []), ...(candidate.conflicts || [])]
        .map((conflict)=>[conflict.conflictId,conflict])).values()];
    } else if (selected.length < limit) selected.push({...candidate,mergedHashes:[candidate.content_hash_sha256]});
  }
  return selected;
}

export function relevantConflicts(conflicts, query) {
  const patterns={
    programme_code:/\b(code|codes|option)\b/i,bba_entrance_documents:/\bbba\b/i,
    // The transport conflict describes the retired 2025-26 PDF only. Current
    // 2026-27 user-verified guidance says service is available and directs
    // callers to Reception for current routes, timings and fares.
    transport:/\b(?:2025\s*[-–]\s*26|historical bus|old bus pdf)\b/i,
    dsy_fee:/(?=.*\b(dsy|tfws|lateral|second year)\b)(?=.*\b(fee|fees|tfws|cost)\b)/i,
    admission_process:/\b(historical|2019|2020|old)\b/i,hostel_fees:/(?=.*\bhostel\b)(?=.*\b(fee|fees|cost|charges|rent|payment)\b)/i,
    ilq_dates:/\b(date|dates|deadline|schedule)\b/i,mtech_cap_url:/\b(portal|url|link)\b/i,
    phd_pet_dates:/\b(date|dates|timetable|schedule)\b/i,phd_vacancy:/\b(vacancy|vacancies|supervisor|supervisors)\b/i
  };
  return (conflicts||[]).filter((conflict)=>!patterns[conflict.topic] || patterns[conflict.topic].test(query));
}

async function decorateEvidence(database, candidates, intent, academicYear, query, entities, filters) {
  if (!candidates.length) return [];
  const ids = candidates.map(({ chunk_id }) => chunk_id);
  const details = rows(await database.query(`
    SELECT rc.chunk_id,s.title AS source_title,sv.final_url AS source_url,
      COALESCE((SELECT MIN(sar.priority) FROM knowledge.source_authority_rules sar
        WHERE sar.active AND sar.source_id=rc.source_id
          AND sar.academic_year IN ('*',COALESCE(rc.academic_year,$2),$2)
          AND sar.topic_key=$3 AND (sar.field_key='*' OR sar.field_key=$4)
          AND (sar.programme_id IS NULL OR sar.programme_id=$5)
          AND (sar.branch_id IS NULL OR sar.branch_id=$6
            OR regexp_replace(sar.branch_id,'^(btech|mtech|phd)_','')=$6)
          AND (sar.route_id IS NULL OR sar.route_id=$7)
          AND (sar.effective_from IS NULL OR sar.effective_from<=CURRENT_DATE)
          AND (sar.effective_to IS NULL OR sar.effective_to>=CURRENT_DATE)),999) AS authority_priority,
      COALESCE((SELECT JSONB_AGG(JSONB_BUILD_OBJECT('content_hash_sha256',pc.content_hash_sha256,'canonical_chunk_id',rc.chunk_id,
        'chunk_id',pc.chunk_id,'source_id',pc.source_id,'source_version_id',pc.source_version_id,
        'provenance_scope',CASE WHEN pc.is_active THEN 'full_chunk' ELSE 'contained_passage' END,
        'supporting_excerpt',CASE WHEN pc.is_active THEN NULL ELSE pc.chunk_text END,
        'extracted_document_id',pc.extracted_document_id,'page_start',pc.page_start,'page_end',pc.page_end,
        'applies_to',pc.applies_to,'discovery_relationships',pp.discovery_relationships,
        'source_title',ps.title,'original_url',pv.original_url,'final_url',pv.final_url))
        FROM knowledge.rag_chunks pc JOIN knowledge.rag_chunk_provenance pp USING(chunk_id)
        JOIN knowledge.sources ps ON ps.source_id=pc.source_id
        JOIN knowledge.source_versions pv ON pv.version_id=pc.source_version_id
        JOIN knowledge.extracted_documents pd ON pd.extracted_document_id=pc.extracted_document_id
        WHERE ((pc.content_hash_sha256=rc.content_hash_sha256 AND pc.is_active AND pc.public_retrieval)
          OR (pc.metadata->>'consolidationMethod'='exact-heading-contained-v1'
            AND pc.metadata->>'consolidated_into_chunk_id'=rc.chunk_id
            AND pc.metadata->>'consolidated_into_content_hash'=rc.content_hash_sha256 AND pd.is_active))
          AND ps.active AND ps.access_class='public' AND ps.public_retrieval
          AND pd.access_class='public' AND pd.extraction_status='succeeded'),'[]'::jsonb) AS all_provenance,
      COALESCE((SELECT JSONB_AGG(DISTINCT JSONB_BUILD_OBJECT('conflictId',sc.conflict_id,'title',sc.title,
          'description',sc.description,'topic',sc.topic_key,'status',sc.resolution_status))
        FROM knowledge.source_conflict_sources scs JOIN knowledge.source_conflicts sc ON sc.conflict_id=scs.conflict_id
        WHERE scs.source_id=rc.source_id AND sc.public_safe AND sc.resolution_status IN ('conflict','requires_live_verification')),'[]'::jsonb) AS conflicts
    FROM knowledge.rag_chunks rc
    JOIN knowledge.sources s ON s.source_id=rc.source_id
    JOIN knowledge.source_versions sv ON sv.version_id=rc.source_version_id
    WHERE rc.chunk_id=ANY($1::text[])`, [ids, academicYear || null, filters.topic || intent || 'general',
      filters.field || '*', filters.programme || entities.program || entities.programme || null,
      filters.branch || entities.branch || null, filters.admissionRoute || entities.admissionRoute || null]));
  const byId = new Map(details.map((detail) => [detail.chunk_id, detail]));
  return candidates.map((candidate) => {
    const decorated = { ...candidate, ...byId.get(candidate.chunk_id) };
    decorated.sourceConflicts = decorated.conflicts;
    decorated.conflicts = relevantConflicts(decorated.conflicts, query);
    return decorated;
  });
}

async function retrieve(database, {
  query,
  normalizedEntities = {},
  intent = null,
  academicYear = null,
  filters = {},
  accessClass = 'public',
  limit = 3,
  candidateLimit = 24,
  env = process.env,
  fetchImpl = fetch,
  signal,
  apiKey = undefined
}) {
  if (accessClass !== 'public') return { status: 'restricted', candidatesConsidered: 0, evidence: [] };
  if (/\b(candidate|applicant|merit|pet result)\b.*\b(name|phone|email|list|result|address)\b/i.test(query)) {
    return {status:'restricted',candidatesConsidered:0,evidence:[]};
  }
  const cleanQuery = normalizeText(query);
  if (!cleanQuery) return { status: 'not_found', candidatesConsidered: 0, evidence: [] };
  const config = getKnowledgeConfig({ env });
  const year=academicYear||normalizedEntities.academicYear||config.activeAcademicYear;
  if (!isValidAcademicYear(year)) return {status:'needs_clarification',missing:['academicYear'],evidence:[],candidatesConsidered:0};
  candidateLimit=Math.max(15,Math.min(30,Number(candidateLimit)||24));
  const historical = Boolean(filters.historical || year!==config.activeAcademicYear);
  filters={...filters,topic:Object.hasOwn(filters,'topic')?filters.topic:({pet:'phd_pet',fee:'fees',contact:'contacts'}[intent] || intent)};
  const base = buildFilterClause({ academicYear: year, normalizedEntities, filters, historical });
  base.params.push(config.embeddingModel);base.sql+=` AND rc.embedding_model=$${base.params.length}`;
  base.params.push(config.embeddingDimension);base.sql+=` AND rc.embedding_dimension=$${base.params.length}`;
  const queryTokens = significantTokens(cleanQuery);
  if(!queryTokens.length)return {status:'not_found',evidence:[],candidatesConsidered:0};
  const lexicalQuery=queryTokens.join(' OR ');
  const started=performance.now();
  const commonSelect = `SELECT rc.* FROM knowledge.rag_chunks rc WHERE ${base.sql}`;
  const lexicalQueryParam = base.params.length + 1;
  const lexicalLimitParam = base.params.length + 2;
  const lexicalPromise = database.query(`SELECT q.*,
      ts_rank_cd(q.lexical_document,websearch_to_tsquery('english',$${lexicalQueryParam})) AS lexical_score
    FROM (${commonSelect}) q
    WHERE q.lexical_document @@ websearch_to_tsquery('english',$${lexicalQueryParam})
    ORDER BY lexical_score DESC,q.chunk_id ASC LIMIT $${lexicalLimitParam}`,
  [...base.params, lexicalQuery, candidateLimit]).then(rows);
  const exactTokenParam = base.params.length + 1;
  const exactLimitParam = base.params.length + 2;
  const exactPromise = database.query(`SELECT q.*,
      (SELECT COUNT(*) FROM UNNEST(q.exact_tokens) token WHERE token=ANY($${exactTokenParam}::text[]))::float AS exact_score
    FROM (${commonSelect}) q
    WHERE q.exact_tokens && $${exactTokenParam}::text[]
    ORDER BY exact_score DESC,LENGTH(q.chunk_text) ASC,q.chunk_id ASC LIMIT $${exactLimitParam}`,
  [...base.params, queryTokens, candidateLimit]).then(rows);
  let semantic = [];
  const warnings=[];
  let textFinished;
  const textPromise=Promise.all([lexicalPromise,exactPromise]).then(result=>{textFinished=performance.now();return result;});
  const semanticPromise=(async()=>{try {
    const embedding = await generateLocalEmbedding({ text: cleanQuery, model: config.embeddingModel,
      dimension: config.embeddingDimension, fetchImpl, task: 'query',
      maxAttempts:2,timeoutMs:3500,signal });
    const vectorType=config.embeddingDimension>2000?'halfvec':'vector';
    const vectorParam = base.params.length + 1;
    const modelParam = base.params.length + 2;
    const dimensionParam = base.params.length + 3;
    const semanticLimitParam = base.params.length + 4;
    semantic = rows(await database.query(`SELECT q.*,
        1-(ec.embedding::${vectorType}(${config.embeddingDimension}) <=> $${vectorParam}::${vectorType}(${config.embeddingDimension})) AS semantic_score
      FROM (${commonSelect}) q
      JOIN knowledge.rag_chunk_embeddings rce ON rce.chunk_id=q.chunk_id
      JOIN knowledge.rag_embedding_cache ec ON ec.embedding_cache_id=rce.embedding_cache_id
      WHERE ec.embedding_model=$${modelParam} AND ec.embedding_dimension=$${dimensionParam}
      ORDER BY ec.embedding::${vectorType}(${config.embeddingDimension}) <=> $${vectorParam}::${vectorType}(${config.embeddingDimension}),q.chunk_id ASC
      LIMIT $${semanticLimitParam}`,
    [...base.params, toPgVector(embedding.values), config.embeddingModel, config.embeddingDimension, candidateLimit]));
  } catch (_error) {
    warnings.push({code:'SEMANTIC_RETRIEVAL_UNAVAILABLE',fallback:'lexical_and_exact_only'});
  }})();
  const [[lexical,exact]]=await Promise.all([textPromise,semanticPromise]);
  const fused = new Map();
  addRank(fused, exact, 'exact');
  addRank(fused, lexical, 'lexical');
  addRank(fused, semantic, 'semantic');
  const retrieved=fused.size;
  // One incidental word (e.g. "mining" in a question about cryptocurrency)
  // is not sufficient evidence. These are acceptance gates, not ranking weights.
  const minimumExactCoverage=Math.ceil(queryTokens.length/2);
  const selectedCandidates=[...fused.values()].filter(c=>c.exact_score>=minimumExactCoverage||c.semantic_score>=0.78)
    .sort((a,b)=>b.fusion-a.fusion || a.chunk_id.localeCompare(b.chunk_id)).slice(0,candidateLimit);
  const candidates = await decorateEvidence(database, selectedCandidates, intent, year, cleanQuery, normalizedEntities, filters);
  // RRF remains the scoring formula; scoped authority and freshness are explicit tiers, not magic weights.
  const ranked = distinctTop(rankCandidates(candidates,{year,historical}),Math.max(1,Math.min(5,limit)));
  const provenance=[...new Map(candidates.flatMap(c=>c.all_provenance || []).map(p=>[p.chunk_id,p])).values()];
  const conflict = ranked.some((candidate) => candidate.conflicts?.length);
  return {
    status: ranked.length ? (conflict ? 'conflict'
      : ranked.every(c=>c.classification==='historical') ? 'historical_only' : 'ok') : 'not_found',
    candidatesConsidered: candidates.length,
    candidatesRetrieved:retrieved,warnings,degraded:warnings.length>0,
    timings:{textRetrievalMs:Math.round(textFinished-started),totalRetrievalMs:Math.round(performance.now()-started)},
    evidence: ranked.map((candidate) => ({
      chunkId: candidate.chunk_id,
      sourceId: candidate.source_id,
      sourceVersionId: candidate.source_version_id,
      text: candidate.chunk_text,
      page: candidate.page_start,
      pageRange: candidate.page_end === candidate.page_start ? null : [candidate.page_start, candidate.page_end],
      heading: candidate.section_label,
      sourceTitle: candidate.source_title,
      sourceUrl: candidate.source_url,
      academicYear: candidate.academic_year,
      classification: candidate.classification,
      topics: candidate.topic_keys,
      programmes: candidate.programme_ids,
      branches: candidate.branch_ids,
      routes: candidate.route_ids,
      conflicts: candidate.conflicts || [],
      sourceConflicts: candidate.sourceConflicts || [],
      provenance:provenance.filter(p=>candidate.mergedHashes.includes(p.content_hash_sha256)||p.canonical_chunk_id===candidate.chunk_id),
      tableProvenance:candidate.table_provenance,
      sourceTextUntrusted:true,
      criticalValuesRequireStructuredFacts:true,
      scores: {
        exact: candidate.exact_score || 0,
        lexical: candidate.lexical_score || 0,
        semantic: candidate.semantic_score || 0,
        fusion: candidate.fusion
      },
      trace: { ranks: candidate.ranks, authorityPriority: Number(candidate.authority_priority) || null }
    }))
  };
}

export async function retrieveEvidence(database,options) {
  const signal=AbortSignal.timeout(Math.max(100,Math.min(15000,options?.timeoutMs || 10000)));
  const boundedDatabase={query:(sql,params)=>database.query(sql,params,{fetchOptions:{signal}})};
  try { return await retrieve(boundedDatabase,{...options,signal}); }
  catch (_error) { return {status:'service_unavailable',candidatesConsidered:0,evidence:[],
    warnings:[{code:'KNOWLEDGE_RETRIEVAL_UNAVAILABLE'}]}; }
}

