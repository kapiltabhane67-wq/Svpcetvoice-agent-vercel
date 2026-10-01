import crypto from 'node:crypto';
import { isValidAcademicYear } from '../../config/knowledge.js';
import { databaseBranch,SERVICE_VERSION } from './policy.js';

const rows=r=>Array.isArray(r)?r:r?.rows||[];
export function createKnowledgeRepository(database,config) {
  return {
    async snapshot() {
      const values=rows(await database.query(`SELECT key,value FROM knowledge.settings
        WHERE key IN ('active_academic_year','embedding_model','embedding_dimension','knowledge_generation')
        UNION ALL SELECT 'service_revision',revision::text FROM knowledge.service_revision WHERE singleton
        UNION ALL SELECT 'database_date',CURRENT_DATE::text
        UNION ALL SELECT 'cache_ready',EXISTS(SELECT 1 FROM pg_trigger
          WHERE tgrelid='knowledge.extracted_pages'::regclass AND tgname='service_revision_changed'
          AND tgenabled IN ('O','A'))::text`));
      const state=Object.fromEntries(values.map(r=>[r.key,r.value]));
      if(!isValidAcademicYear(state.active_academic_year)||!state.service_revision)throw new Error('Knowledge settings unavailable');
      const generation=crypto.createHash('sha256').update(JSON.stringify([SERVICE_VERSION,Object.entries(state).sort(([a],[b])=>a.localeCompare(b)),
        config.embeddingModel,config.embeddingDimension])).digest('hex').slice(0,24);
      return {generation,academicYear:state.active_academic_year,embeddingModel:state.embedding_model,
        embeddingDimension:Number(state.embedding_dimension),revision:state.service_revision,cacheReady:state.cache_ready==='true'};
    },
    async facts(plan,context) {
      if(!plan.types.length)return [];
      const c=plan.isolatedScope?{}:context;
      // Fixed SQL, bound values; callers cannot provide relation names or SQL filters.
      return rows(await database.query(`SELECT p.*,pn.canonical_name programme_name,b.canonical_name branch_name,
          en.canonical_name exam_name,fr.row_label,fr.condition_data row_conditions,
          COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'factId',p.fact_id,'evidenceId',fe.fact_evidence_id,'sourceId',s.source_id,
            'sourceVersionId',sv.version_id,'sourceTitle',s.title,'sourceUrl',COALESCE(sv.final_url,s.canonical_uri),
            'page',fe.page_number,'section',fe.section_label,'table',fe.table_label,'row',fe.row_key,
            'academicYear',sv.academic_year,'sourceDate',sv.source_date,'classification',s.classification,
            'text',fe.evidence_text,'accessClass',s.access_class,'authority',COALESCE((
              SELECT jsonb_agg(jsonb_build_object('ruleId',ar.authority_rule_id,'topic',ar.topic_key,
                'field',ar.field_key,'priority',ar.priority,'outcome',aa.assessment_outcome))
              FROM knowledge.fact_authority_assessments aa
              JOIN knowledge.source_authority_rules ar USING(authority_rule_id)
              WHERE aa.fact_id=p.fact_id AND aa.source_version_id=sv.version_id AND ar.active
                AND aa.assessment_outcome IN ('supports','tied','contradicts')
                AND ar.topic_key=p.topic_key AND ar.field_key IN ('*',p.field_key)
                AND ar.academic_year IN ('*',p.academic_year)
                AND (ar.source_id IS NULL OR ar.source_id=s.source_id)
                AND ar.authority_group=s.authority_group
                AND (ar.institution_id IS NULL OR ar.institution_id=p.institution_id)
                AND (ar.programme_id IS NULL OR ar.programme_id=p.programme_id)
                AND (ar.branch_id IS NULL OR ar.branch_id=p.branch_id)
                AND (ar.route_id IS NULL OR ar.route_id=p.route_id)
                AND (ar.effective_from IS NULL OR ar.effective_from<=CURRENT_DATE)
                AND (ar.effective_to IS NULL OR ar.effective_to>=CURRENT_DATE)
            ),'[]'::jsonb)))
          FROM knowledge.fact_evidence fe
          JOIN knowledge.source_versions sv ON sv.version_id=fe.source_version_id
          JOIN knowledge.sources s ON s.source_id=sv.source_id
          JOIN knowledge.extracted_pages ep ON ep.extracted_page_id=fe.extracted_page_id
          JOIN knowledge.extracted_documents ed ON ed.extracted_document_id=ep.extracted_document_id
          WHERE fe.fact_id=p.fact_id AND fe.evidence_status='verified' AND fe.public_retrieval
            AND fe.access_class='public' AND s.access_class='public' AND s.active AND s.public_retrieval
            AND ed.extraction_status='succeeded' AND ed.access_class='public'
            AND ep.version_id=sv.version_id AND ep.page_number=fe.page_number
            AND (sv.is_active OR (p.record_status='historical' AND sv.status='historical'))
          ),'[]'::jsonb) evidence,
          COALESCE((SELECT jsonb_agg(jsonb_build_object('conflictId',g.conflict_group_id,'reason',g.conflict_reason))
            FROM knowledge.fact_conflict_members m JOIN knowledge.fact_conflict_groups g USING(conflict_group_id)
            WHERE m.fact_id=p.fact_id AND g.access_class='public' AND g.conflict_state='open'),'[]'::jsonb) conflicts
        FROM knowledge.public_typed_facts p
        LEFT JOIN knowledge.programmes pn ON pn.programme_id=p.programme_id
        LEFT JOIN knowledge.branches b ON b.branch_id=p.branch_id
        LEFT JOIN knowledge.entrance_exams en ON en.exam_id=p.typed_value->>'exam_id'
        LEFT JOIN knowledge.fee_schedule_rows fr ON fr.fee_row_id=p.typed_value->>'fee_row_id'
        WHERE p.fact_type=ANY($1::text[]) AND p.record_status IN ('current','historical')
          AND p.academic_year<=$5
          AND ($2::text IS NULL OR p.programme_id IS NULL OR p.programme_id=$2)
          AND ($3::text IS NULL OR p.branch_id IS NULL OR p.branch_id=$3)
          AND ($4::text IS NULL OR p.route_id IS NULL OR p.route_id=$4)
        ORDER BY p.academic_year DESC,p.field_key,p.fact_id LIMIT 600`,
      [plan.types,c.program||null,databaseBranch(c),c.admissionRoute||null,context.academicYear]));
    },
    async conflicts(topics,year) {
      if(!topics.length)return [];
      return rows(await database.query(`SELECT sc.conflict_id,sc.topic_key,sc.title,sc.description,
          sc.resolution_status,
          COALESCE(jsonb_agg(DISTINCT jsonb_build_object('sourceId',s.source_id,'sourceTitle',s.title,
            'sourceUrl',COALESCE(sv.final_url,s.canonical_uri),'sourceVersionId',sv.version_id,
            'academicYear',sv.academic_year,'classification',s.classification,'sourceDate',sv.source_date))
            FILTER(WHERE s.source_id IS NOT NULL),'[]'::jsonb) evidence
        FROM knowledge.source_conflicts sc
        JOIN knowledge.source_conflict_sources cs ON cs.conflict_id=sc.conflict_id
        JOIN knowledge.sources s ON s.source_id=cs.source_id AND s.access_class='public' AND s.active
        JOIN knowledge.source_versions sv ON sv.source_id=s.source_id AND sv.is_active
          AND (sv.academic_year IS NULL OR sv.academic_year=$2)
        WHERE sc.public_safe AND sc.topic_key=ANY($1::text[])
          AND sc.resolution_status IN ('conflict','requires_live_verification')
        GROUP BY sc.conflict_id`,[topics,year]));
    },
    async conflictEvidence(topics,year) {
      // Public official excerpts explaining registered discrepancies, never candidate records.
      const sources=topics.includes('phd_vacancy')?['svpcet-phd-vacancy-status']:['svpcet-admissions-hub'];
      return rows(await database.query(`SELECT ep.page_number,ep.normalized_text,s.source_id,s.title,
          sv.version_id,sv.final_url,sv.academic_year
        FROM knowledge.extracted_pages ep JOIN knowledge.extracted_documents ed USING(extracted_document_id)
        JOIN knowledge.sources s ON s.source_id=ep.source_id
        JOIN knowledge.source_versions sv ON sv.version_id=ep.version_id
        WHERE s.source_id=ANY($1::text[]) AND s.active AND s.access_class='public'
          AND sv.is_active AND (sv.academic_year IS NULL OR sv.academic_year=$2)
          AND ed.is_active AND ed.extraction_status='succeeded' AND ed.access_class='public'
        ORDER BY ep.page_number LIMIT 10`,[sources,year]));
    },
    async historicalYears() {
      return rows(await database.query(`SELECT DISTINCT academic_year FROM knowledge.rag_chunks
        WHERE is_active AND public_retrieval AND access_class='public' AND classification='historical'
        AND academic_year IS NOT NULL ORDER BY academic_year DESC LIMIT 5`)).map(r=>r.academic_year);
    }
  };
}
