import { CATEGORY_GROUPS } from './policy.js';
import { instructionLike } from './validation.js';

const priority=f=>Math.min(...f.evidence.flatMap(e=>(e.authority||[])
  .filter(a=>a.outcome==='supports'||a.outcome==='tied').map(a=>Number(a.priority))));
const key=f=>[f.fact_type,f.field_key,f.programme_id,f.branch_id,f.route_id].join('|');

export function selectStructuredFacts(candidates,context,plan,activeYear,now=new Date()) {
  const requestedYear=context.academicYear||activeYear;
  let eligible=candidates.filter(f=>f.typed_value && f.evidence?.length && Number(f.confidence??1)>=0.8
    && !instructionLike(JSON.stringify(f.typed_value))
    && f.evidence.every(e=>e.accessClass==='public'&&!instructionLike(e.text))
    && Number.isFinite(priority(f)));
  const group=CATEGORY_GROUPS[context.category];
  eligible=eligible.filter(f=>{
    if(plan.fieldTerms?.length&&!plan.fieldTerms.some(term=>f.field_key.split('_').some(token=>token.replace(/s$/,'')===term)))return false;
    if(plan.intent==='fee' && f.category_id && f.category_id!=='all_categories' && f.category_id!==group)return false;
    if(['eligibility','admission_overview'].includes(plan.intent)) {
      if(/reserved/.test(f.field_key))return group==='obc_ebc';
      if(/minimum_percentage.*open/.test(f.field_key)&&group&&group!=='open_oms')return false;
    } else if(f.category_id && !['all_categories',group].includes(f.category_id) && context.category)return false;
    if(f.gender_scope!=='all'&&f.gender_scope!==context.gender)return false;
    if(f.domicile_scope!=='all'&&f.domicile_scope!==context.domicile)return false;
    if(f.minority_scope!=='all'&&f.minority_scope!==(context.candidateType==='minority'?'minority':'non_minority'))return false;
    if(context.entranceExam&&f.fact_type==='entrance_exam_requirement') {
      const exam=context.entranceExam==='mah_bca_bba_bms_bbm_cet'?'mah_bba_bca_cet':context.entranceExam;
      if(f.typed_value.exam_id!==exam)return false;
    }
    if(plan.intent==='eligibility'&&/\bsubjects?\b/.test(plan.question))return f.typed_value.value_kind==='subject';
    if(plan.intent==='eligibility'&&/\b(minimum|percentage|marks)\b/.test(plan.question))return f.typed_value.value_kind==='percentage';
    if(plan.intent==='deadline'&&!f.typed_value.is_deadline)return false;
    if(plan.intent==='deadline'&&!/refund|cancellation/.test(plan.question)&&/refund|cancellation/.test(f.field_key))return false;
    if(plan.intent==='date'&&/\b(open|opening|start|starting)\b/.test(plan.question)&&!/open|start/.test(f.field_key))return false;
    if(plan.intent==='contact') {
      const purpose=plan.question.match(/\b(accounts?|admission|placement|scholarship|reception|phd)\b/)?.[1];
      if(purpose&&!f.field_key.startsWith(purpose.replace('account','accounts').replace('accountss','accounts')))return false;
    }
    return true;
  });
  const inYear=eligible.filter(f=>f.academic_year===requestedYear);
  let historical=false;
  if(inYear.length)eligible=inYear;
  else {
    const older=eligible.filter(f=>f.academic_year<requestedYear);
    const latest=older.map(f=>f.academic_year).sort().at(-1);
    eligible=older.filter(f=>f.academic_year===latest);historical=eligible.length>0;
  }
  if(requestedYear!==activeYear)historical=eligible.length>0;
  if(!historical)eligible=eligible.filter(f=>(!f.effective_from||f.effective_from.slice(0,10)<=now.toISOString().slice(0,10))
    && (!f.effective_to||f.effective_to.slice(0,10)>=now.toISOString().slice(0,10)));
  // Most-specific applicable dimension overrides a general row only for the same field.
  const specificity=f=>(f.gender_scope===context.gender?4:0)+(f.category_id===group?2:0)+(f.branch_id?1:0);
  const grouped=new Map();
  for(const fact of eligible){const k=key(fact);if(!grouped.has(k))grouped.set(k,[]);grouped.get(k).push(fact);}
  const selected=[];const conflicts=[];
  for(const entries of grouped.values()) {
    const max=Math.max(...entries.map(specificity));
    let applicable=entries.filter(f=>specificity(f)===max);
    if(!historical&&applicable.some(f=>f.record_status==='current'))applicable=applicable.filter(f=>f.record_status==='current');
    const best=Math.min(...applicable.map(priority));
    const controlling=applicable.filter(f=>priority(f)===best);
    const signatures=new Set(controlling.map(f=>{
      const fields=Object.entries(f.typed_value).filter(([k])=>!['fact_id','fee_row_id'].includes(k));
      return JSON.stringify(Object.fromEntries(fields.sort(([a],[b])=>a.localeCompare(b))));
    }));
    const equalAuthorityContradiction=applicable.some(f=>f.evidence.some(e=>(e.authority||[])
      .some(a=>a.outcome==='contradicts'&&Number(a.priority)<=best)));
    if(signatures.size>1 || equalAuthorityContradiction || applicable.some(f=>f.conflicts?.length||['potential','confirmed'].includes(f.conflict_status))) {
      conflicts.push({topic:entries[0].topic_key,field:entries[0].field_key,
        reason:'Applicable assertions disagree or have an unresolved conflict.',assertionIds:applicable.map(f=>f.fact_id)});
      selected.push(...applicable);
    }else selected.push(...controlling);
  }
  let status=selected.length?(conflicts.length?'conflict':historical||selected.every(f=>f.record_status==='historical')?'historical_only':'ok'):
    candidates.length?'low_confidence':'not_found';
  const warnings=[];
  if(plan.requiredValueField && !selected.some(f=>f.typed_value[plan.requiredValueField]!=null)) {
    status='not_found';selected.splice(0);warnings.push({code:'EXACT_TYPED_VALUE_NOT_AVAILABLE'});
  }
  if(plan.fieldTerms?.length&&!selected.length){status='not_found';warnings.push({code:'EXACT_TYPED_VALUE_NOT_AVAILABLE'});}
  if(candidates.length>=600&&status!=='conflict'){status='low_confidence';warnings.push({code:'STRUCTURED_RESULT_LIMIT_REACHED'});}
  if(['eligibility','admission_overview'].includes(plan.intent)&&selected.length) {
    warnings.push({code:'ELIGIBILITY_REFERENCE_NOT_PERSONAL_DECISION',message:'These stored criteria are not a complete personal eligibility assessment; programme-specific alternatives and conditions must also be checked.'});
    // Stage-6 legacy reserved rows lack fully typed Maharashtra/category conditions.
    // Do not turn that incomplete scope into an unconditional reduced threshold.
    if(context.category&&!['open','oms'].includes(context.category)) {
      status=conflicts.length?'conflict':'low_confidence';
      warnings.push({code:'ELIGIBILITY_APPLICABILITY_NOT_FULLY_TYPED',message:'The stored reserved-category criteria do not fully encode category/domicile applicability. Official confirmation is required.'});
    }
    if(context.candidateType||context.domicile||context.board) {
      status=conflicts.length?'conflict':'low_confidence';
      warnings.push({code:'PERSONAL_SCOPE_REQUIRES_VALIDATION'});
    }
  }
  if(plan.types.includes('cutoff')&&!selected.length)warnings.push({code:'CUTOFF_DIMENSIONS_REQUIRED',message:'Cut-offs depend on branch, category, round and seat type; verify the appropriate current CET Cell information.'});
  return {status,selected,conflicts,warnings};
}
