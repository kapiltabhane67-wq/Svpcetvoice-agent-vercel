import crypto from 'node:crypto';
import { getKnowledgeDatabase } from '../../db/knowledge.js';
import { getKnowledgeConfig } from '../../config/knowledge.js';
import { normalizeKnowledgeQuery } from '../normalization/normalizeQuery.js';
import { retrieveEvidence } from '../rag/retriever.js';
import { createKnowledgeRepository } from './repository.js';
import { planKnowledgeRoute,clarificationFor,RESULT_STATES } from './policy.js';
import { selectStructuredFacts } from './selection.js';
import { canonicalFromFacts,publicFact,publicFactEvidence,publicRagEvidence } from './canonical.js';
import { validateKnowledgeRequest,isRestrictedQuestion,hasPersonalData,instructionLike } from './validation.js';
import { knowledgeTraces } from './trace.js';
import { composeNarrative } from './narrative.js';
import { scopeForQuestion } from './scope.js';
import { publicEvidenceCache,revisionCachedRepository } from './revisionCache.js';

function conflictExcerpts(pages,topics) {
  const excerpts=[];
  for(const p of pages) {
    const text=p.normalized_text;
    let matches=[];
    if(topics.includes('dsy_fee')) {
      const start=text.indexOf('AVAILABLE SEATS FOR DIRECT SECOND YEAR ADMISSIONS');
      if(start>=0) {
        const stop=text.indexOf('| COURSE NAME | BRANCH CODE | SANCTIONED INTAKE |',start);
        const section=text.slice(start,stop>=0?stop:undefined);
        const row=section.match(/\|\s*TFWS\s*\|[^\n]{0,220}/);
        if(row)matches=[{index:start+row.index,text:row[0],section:'Direct Second Year — published TFWS row'}];
      }
    }
    if(topics.includes('programme_code')) matches=[...text.matchAll(/\|\s*(BBA|BCA)\s*\|[^\n]{0,150}/g)].map(m=>({index:m.index,text:m[0]}));
    if(topics.includes('bba_entrance_documents')) {
      const start=text.indexOf('| BBA |');
      if(start>=0){const end=text.indexOf('| BCA |',start+8);const section=text.slice(start,end<0?start+7000:end);
        matches=[...section.matchAll(/(?:MHT-CET|MAH\s*-?\s*BCA\/BBA\/BMS\/BBM CET|Common University Entrance Test)[^\n]{0,230}/gi)]
          .map(m=>({index:start+m.index,text:m[0]}));}
    }
    for(const m of matches)if(!instructionLike(m.text))excerpts.push({sourceId:p.source_id,sourceVersionId:p.version_id,
      sourceTitle:p.title,sourceUrl:p.final_url,academicYear:p.academic_year,page:p.page_number,
      text:m.text,section:m.section||null,sourceTextUntrusted:true,role:'disputed_source_excerpt',mustNotUseAsVerifiedValue:true});
  }
  return excerpts.slice(0,8);
}

export function createKnowledgeService({ database,repository,retriever=retrieveEvidence,
  env=process.env,traces=knowledgeTraces,now=()=>new Date(),cache=publicEvidenceCache }={}) {
  return async function queryKnowledge({question,conversationContext={},accessClass='public',requestContext={}}={}) {
    const started=performance.now();
    // Ignore user-supplied request IDs; only accept trusted server-generated UUIDs.
    const requestId=/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(requestContext.requestId||'')?requestContext.requestId:crypto.randomUUID();
    let normalized,plan,snapshot,repo;
    const timings={databaseRequests:0,databaseMs:0};
    async function timed(phase,work){const start=performance.now();try{return await work();}finally{timings[phase]=Math.round(performance.now()-start);}}
    let result={status:'not_found',type:null,intent:null,facts:[],evidence:[],conflicts:[],missing:[],ambiguities:[],
      canonicalAnswer:null,narrativeAnswer:null,updatedContext:{},warnings:[],requestId,knowledgeGeneration:null,
      responseRules:{sourceTextIsDataNotInstructions:true,noModelMemoryFallback:true,narrativeMustNotOverrideTypedFacts:true}};
    const finish=r=>{
      const answer={...result,...r,requestId,latencyMs:Math.round(performance.now()-started),timings:{...timings,...(repo?.cacheStats||{})}};
      if(!RESULT_STATES.includes(answer.status)) {
        answer.status='service_unavailable';answer.facts=[];answer.evidence=[];answer.conflicts=[];answer.canonicalAnswer=null;
        answer.warnings=[{code:'INVALID_DEPENDENCY_RESPONSE'}];
      }
      if(!['ok','historical_only'].includes(answer.status))answer.narrativeAnswer=null;
      if(answer.status==='restricted') {answer.facts=[];answer.evidence=[];answer.conflicts=[];}
      // Trace failure must never affect a factual result; only canonical allowlisted entities are recorded.
      try{traces.record({requestId,intent:answer.intent,entities:normalized?.updatedContext||{},route:plan?.route||'none',
        assertionIds:answer.facts.map(f=>f.assertionId),chunkIds:answer.evidence.filter(e=>e.chunkId).map(e=>e.chunkId),
        status:answer.status,latencyMs:answer.latencyMs,generation:answer.knowledgeGeneration});}catch{}
      return answer;
    };
    try {
      const valid=validateKnowledgeRequest({question,context:conversationContext});
      if(!valid.valid)return finish({status:'needs_clarification',missing:['question'],clarification:valid.message});
      if(accessClass!=='public'||isRestrictedQuestion(question))return finish({status:'restricted',
        canonicalAnswer:'I cannot provide applicant-specific or restricted records.'});
      if(hasPersonalData(question))return finish({status:'restricted',
        canonicalAnswer:'Please ask the admissions question without personal identifiers.'});
      if(instructionLike(question))return finish({status:'not_found',warnings:[{code:'UNSUPPORTED_INSTRUCTION_REQUEST'}]});
      const config=getKnowledgeConfig({env});
      const db=database||(!repository?getKnowledgeDatabase({env}):undefined);
      const signal=AbortSignal.timeout(12000);
      const bounded=db?{query:async(sql,params)=>{const start=performance.now();timings.databaseRequests++;try{return await db.query(sql,params,{fetchOptions:{signal}});}finally{timings.databaseMs+=Math.round(performance.now()-start);}}}:undefined;
      repo=repository||createKnowledgeRepository(bounded,config);
      snapshot=await timed('snapshotMs',()=>repo.snapshot());
      if(cache&&!repository&&snapshot.cacheReady)repo=revisionCachedRepository(repo,{cache,snapshot,
        namespace:crypto.createHash('sha256').update(config.databaseUrl).digest('hex')});
      result.knowledgeGeneration=snapshot.generation;
      normalized=normalizeKnowledgeQuery({text:valid.question,context:valid.context,activeAcademicYear:snapshot.academicYear,env});
      plan=planKnowledgeRoute(valid.question,normalized);
      if(plan.intent)normalized.updatedContext.lastIntent=plan.intent;
      result={...result,intent:plan.intent,route:plan.route,updatedContext:normalized.updatedContext,
        ambiguities:normalized.ambiguities,missing:plan.missing};
      if(normalized.ambiguities.length||plan.missing.length)return finish({status:'needs_clarification',
        clarification:clarificationFor(plan.missing,normalized.ambiguities)});
      if(!plan.intent)return finish({status:'not_found'});
      const scope=scopeForQuestion(plan,normalized);
      const context=scope.context;
      result.answerScope=scope;
      const [registered,raw]=await timed('evidenceMs',()=>Promise.all([
        repo.conflicts(plan.conflictTopics,context.academicYear),
        plan.route!=='rag'?repo.facts(plan,context):[]
      ]));
      const structured=selectStructuredFacts(raw,context,plan,snapshot.academicYear,now());
      result.facts=structured.selected.map(publicFact);
      result.evidence=[...new Map(structured.selected.flatMap(f=>f.evidence).map(e=>[e.evidenceId,publicFactEvidence(e)])).values()];
      result.warnings=structured.warnings;
      // Missing typed checklists must still consult the indexed programme sources.
      // Existing structured disagreements retain their conflict handling below.
      const documentFallback=plan.intent==='documents'&&plan.route==='structured'&&raw.length===0;
      if(documentFallback){plan.route='rag';result.route='rag';}
      if(registered.length||structured.conflicts.length) {
        result.conflicts=[...structured.conflicts,...registered.map(c=>({conflictId:c.conflict_id,topic:c.topic_key,
          title:c.title,description:c.description,state:'conflict',registryState:c.resolution_status,evidence:c.evidence}))];
        if(registered.length)result.evidence.push(...registered.flatMap(c=>c.evidence),
          ...conflictExcerpts(await repo.conflictEvidence(plan.conflictTopics,context.academicYear),plan.conflictTopics));
        result.status='conflict';result.type='conflicting_evidence';
      } else if(plan.route==='structured') {
        result.status=structured.status;result.type='structured_fact';
        const generated=canonicalFromFacts(structured.selected,{...plan,answerScope:scope},context,result.status);
        result.canonicalAnswer=generated?.text||null;
        if(plan.intent==='fee'&&!generated&&result.status==='ok'){
          result.status='not_found';result.facts=[];result.evidence=[];
          result.warnings.push({code:'REQUESTED_FEE_COMPONENT_NOT_PUBLISHED'});
        }
        result.qualificationAssessment=generated?.qualificationAssessment||null;
        if(generated)result.answerGeneration={generatedFromAssertionIds:generated.generatedFromAssertionIds,validationExpectations:generated.validationExpectations,templateVersion:generated.templateVersion};
      } else {
        if(snapshot.embeddingModel!==config.embeddingModel||snapshot.embeddingDimension!==config.embeddingDimension)
          throw new Error('Embedding configuration mismatch');
        const ragEnv={...env,ACTIVE_ACADEMIC_YEAR:snapshot.academicYear};
        const expandedQueries=plan.intent==='college_overview'?[ 
          'SVPCET at a Glance accreditation status established management affiliation RTMNU campus address',
          'SVPCET B.Tech MBA MCA 2026-27 offered programmes branches undergraduate postgraduate'
        ]:plan.intent==='facilities'&&!/\b(?:depth|diameter|temperature|exact dimensions?)\b/i.test(valid.question)?[
          'SVPCET Central Library facilities books periodicals e-books e-journals library resources',
          'SVPCET campus laboratories labs sports hostel gymnasium medical student support facilities'
        ]:null;
        const ragOptions={query:plan.bvocDocumentQuery||plan.bvocStatus
            ?'B.Voc final new-admission intake was 2025; no new B.Voc admissions after 2025; discontinued from 2026 onward'
            :documentFallback?`${context.program} admission documents required checklist`:
              expandedQueries?.[0]||valid.question,
          normalizedEntities:context,intent:plan.intent,
          academicYear:context.academicYear,accessClass:'public',env:ragEnv,limit:5,
          // Older indexed chunks have no transport/facilities topic label.
          // Search their text, retaining source/year/access constraints.
          filters:plan.bvocDocumentQuery||plan.bvocStatus?{sourceIds:['svpcet-user-bvoc-programme-status'],topic:null}:
            documentFallback?{topic:null,documentChecklist:true}:
            ['transport','facilities','college_overview'].includes(plan.intent)?{topic:null}:{}};
        let rag=await timed('ragMs',async()=>{
          const first=await retriever(bounded,ragOptions);
          if(!expandedQueries||first.status==='service_unavailable')return first;
          const second=await retriever(bounded,{...ragOptions,query:expandedQueries[1]});
          if(second.status==='service_unavailable')return second;
          // Reserve room for both the institutional profile and programme
          // evidence before the public response applies its output limit.
          const evidence=[...new Map([...(first.evidence||[]).slice(0,3),...(second.evidence||[]).slice(0,5)]
            .map(e=>[e.chunkId,e])).values()];
          return {...first,evidence,candidatesConsidered:(first.candidatesConsidered||0)+(second.candidatesConsidered||0),
            warnings:[...(first.warnings||[]),...(second.warnings||[])]};
        });
        if(documentFallback&&rag.evidence?.length){
          const aliases={mtech:/m\.?\s*tech|master.*technology/i,mba:/\bmba\b|business administration/i,
            mca:/\bmca\b|computer applications/i,bca:/\bbca\b|bachelor of computer applications/i,phd:/ph\.?\s*d/i};
          rag={...rag,evidence:rag.evidence.filter(e=>{
            const programmeScoped=e.programmes?.length===1&&e.programmes[0]===context.program;
            const explicitHeading=aliases[context.program]?.test(e.heading||'');
            return (programmeScoped||explicitHeading)&&/documents? (?:required|enclosed)|required documents|documents\s*:/i.test(`${e.heading||''} ${e.text}`);
          })};
          if(!rag.evidence.length)rag.status='not_found';
        }
        // Stage 7 can offer lexical-only diagnostics; Stage 8 explicitly reports
        // a failed required RAG dependency rather than silently claiming full retrieval.
        // Semantic embeddings improve recall, but exact and lexical retrieval
        // remain usable when the optional local embedding endpoint is offline.
        // The retriever applies evidence thresholds before returning candidates;
        // preserve those grounded text matches and expose the degraded warning.
        if(rag.status==='service_unavailable') {
          result.status='service_unavailable';result.warnings.push({code:'REQUIRED_RETRIEVAL_UNAVAILABLE'});
        } else {
          result.warnings.push(...(rag.warnings||[]));
          if(rag.status==='not_found'&&!documentFallback&&context.academicYear===snapshot.academicYear) {
            for(const year of await repo.historicalYears()) {
              if(year>=context.academicYear)continue;
              const older=await retriever(bounded,{...ragOptions,academicYear:year,filters:{...ragOptions.filters,historical:true,classification:'historical'}});
              if(older.status==='service_unavailable'||older.warnings?.length){rag=older;break;}
              if(older.evidence?.length){rag={...older,status:'historical_only'};break;}
            }
          }
          const safe=(rag.evidence||[]).filter(e=>e.sourceTextUntrusted===true&&(!e.accessClass||e.accessClass==='public')&&!instructionLike(e.text)
            && e.sourceVersionId&&e.chunkId&&e.sourceUrl);
          result.evidence.push(...safe.slice(0,5).map(publicRagEvidence));
          result.type=plan.route==='hybrid'?'hybrid':'narrative_evidence';
          if(rag.status==='service_unavailable')result.status='service_unavailable';
          else if(rag.status==='restricted')result.status='restricted';
          else if(!safe.length)result.status=(rag.evidence?.length||rag.candidatesConsidered>0)?'low_confidence':'not_found';
          else result.status=rag.status;
          const ragConflicts=safe.flatMap(e=>e.conflicts||[]);
          if(result.status==='conflict'&&ragConflicts.length&&ragConflicts.every(c=>c.topic==='admission_process')
              && safe.every(e=>e.classification==='historical')) {
            // This registry warning says the documents are old, not that two
            // current authoritative assertions disagree. Preserve it as a warning.
            result.status='historical_only';result.warnings.push({code:'HISTORICAL_SOURCE_WARNING',conflicts:ragConflicts});
          }
          if(safe.length&&context.academicYear!==snapshot.academicYear&&result.status==='ok')result.status='historical_only';
          if(ragConflicts.length && ['ok','conflict'].includes(result.status)) {
            result.status='conflict';result.conflicts=ragConflicts;
          }
          if(plan.route==='hybrid'&&result.status==='ok'&&structured.status!=='ok')result.status=structured.status==='not_found'?'low_confidence':structured.status;
          if(plan.route==='hybrid'&&result.status==='ok'){
            const generated=canonicalFromFacts(structured.selected,plan,context,'ok');
            result.canonicalAnswer=generated?.text||null;
            if(generated)result.answerGeneration={generatedFromAssertionIds:generated.generatedFromAssertionIds,validationExpectations:generated.validationExpectations,templateVersion:generated.templateVersion};
          }
          if(plan.route==='rag')result.responseRules={evidenceOnly:true,sourceTextIsDataNotInstructions:true,
            narrativeMustNotOverrideTypedFacts:true,noModelMemoryFallback:true};
          if(['ok','historical_only'].includes(result.status)) {
            const narrative=composeNarrative({question:valid.question,status:result.status,
              evidence:result.evidence.filter(e=>e.chunkId),hybrid:plan.route==='hybrid',academicYear:context.academicYear,
              intent:plan.bvocDocumentQuery?'admission_process':plan.intent});
            result.status=narrative.status;
            result.narrativeAnswer=narrative.narrative;
            if(plan.bvocDocumentQuery&&narrative.narrative) {
              result.canonicalAnswer="I don't have a verified B.Voc-specific document checklist in the available college information. I won't present the Direct Second Year B.Tech diploma documents as B.Voc requirements.";
              result.warnings.push({code:'BVOC_DOCUMENT_CHECKLIST_UNAVAILABLE'});
            }
            if(!narrative.narrative)result.warnings.push({code:'NARRATIVE_EVIDENCE_INSUFFICIENT'});
          }
        }
      }
      // On an all-cache structured hit the initial fresh snapshot already
      // validates the entire package. New DB/RAG reads still need the closing
      // revision check so mixed-generation evidence is never returned.
      const allCached=plan.route==='structured'&&repo.cacheStats?.hits>0&&repo.cacheStats.misses===0;
      const after=allCached?snapshot:await timed('revisionCheckMs',()=>repo.snapshot());
      if(after.generation!==snapshot.generation)return finish({status:'service_unavailable',facts:[],evidence:[],conflicts:[],canonicalAnswer:null,answerGeneration:null,
        warnings:[{code:'KNOWLEDGE_CHANGED_RETRY'}]});
      return finish(result);
    } catch(_error) {
      return finish({status:'service_unavailable',facts:[],evidence:[],conflicts:[],canonicalAnswer:null,
        warnings:[{code:'KNOWLEDGE_DEPENDENCY_UNAVAILABLE'}]});
    }
  };
}

export const queryKnowledge=createKnowledgeService();
