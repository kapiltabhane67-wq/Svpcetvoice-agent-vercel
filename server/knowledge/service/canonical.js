import { qualificationAssessment } from './qualification.js';
const label=s=>String(s||'').replaceAll('_',' ');
const number=n=>new Intl.NumberFormat('en-IN',{maximumFractionDigits:4}).format(Number(n));
const money=(n,c)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:c||'INR',maximumFractionDigits:2,minimumFractionDigits:0}).format(Number(n));
const time=(value,zone)=>new Intl.DateTimeFormat('en-IN',{dateStyle:'long',timeStyle:'short',timeZone:zone||'Asia/Kolkata'}).format(new Date(value));

export function formatFact(f) {
  const v=f.typed_value;
  switch(f.fact_type) {
    case 'fee_component':return `${label(v.component_code)}: ${money(v.amount,v.currency_code)}`;
    case 'sanctioned_intake':return `${f.branch_name||f.programme_name}: sanctioned intake ${number(v.sanctioned_intake)} (not current vacancy)`;
    case 'programme_code':return `${f.branch_name||f.programme_name}: ${label(v.code_type)} ${v.code_value}`;
    case 'eligibility_rule': {
      const category=/\bopen\b/.test(label(v.criterion_code))?' (open category only)':/\breserved\b/.test(label(v.criterion_code))?' (reserved-category applicability must be checked)':'';
      return `${label(v.criterion_code)}${category}: ${v.percentage_value!=null?`${v.comparison_operator==='gte'?'at least ':''}${number(v.percentage_value)}%`:v.text_value??v.integer_value??v.numeric_value}`;
    }
    case 'entrance_exam_requirement':return `${f.exam_name||label(v.exam_id)}: ${label(v.requirement_type)}, ${label(v.score_requirement)}`;
    case 'required_document':return `${v.document_name}${v.requirement_level==='conditional'?` (${v.condition_text})`:''}`;
    case 'admission_date':return `${label(v.event_name)}: ${time(v.ends_at||v.starts_at,v.timezone_name)} (${v.timezone_name})`;
    case 'contact_point':return `${v.contact_label}: ${v.display_value}`;
    case 'hostel_fee':return `${label(v.fee_type)}: ${money(v.amount,v.currency_code)} (${label(v.payment_frequency)})`;
    case 'hostel_capacity':return `${label(v.hostel_id)}: ${v.capacity} ${v.capacity_type}`;
    case 'hostel_feature':return `${label(v.feature_code)}: ${v.is_available?'available':'not available'}`;
    case 'phd_vacancy':return `${f.branch_name}: published ${v.vacancy_count} ${label(v.vacancy_type)} vacancies as of ${String(v.vacancy_as_of).slice(0,10)}; not live availability`;
    case 'pet_exam_pattern':return [v.total_questions!=null?`${v.total_questions} questions`:null,
      v.total_marks!=null?`${v.total_marks} marks`:null,v.duration_minutes!=null?`${v.duration_minutes} minutes`:null,
      v.qualifying_percentage!=null?`qualifying percentage ${v.qualifying_percentage}%`:null,
      v.negative_marking!=null?`negative marking: ${v.negative_marking?'yes':'no'}`:null].filter(Boolean).join('; ');
    case 'phd_regulation':return `${label(v.regulation_code)}: ${v.text_value??v.integer_value??v.numeric_value??v.duration_months??v.percentage_value??v.boolean_value}`;
    case 'programme_duration':return `${f.programme_name}: ${v.duration_months} months`;
    default:return null;
  }
}

export function canonicalFromFacts(facts,{intent,question,answerScope},context,status) {
  if(!facts.length||!['ok','historical_only'].includes(status))return null;
  let spoken=facts;
  const assessment=intent==='eligibility'?qualificationAssessment(facts,context):null;
  if(assessment?.referenceQualifications.length)spoken=facts.filter(f=>assessment.generatedFromAssertionIds.includes(f.fact_id));
  if(intent==='fee'&&context.program!=='phd') {
    const field=/\binstal[l]?ments?\b/.test(question)?'instalment':/\bregistration\b/.test(question)?'registration_fee':
      /\blate\b/.test(question)?'late_fee_per_day':/\btuition\b/.test(question)?'tuition_fee':/\bdevelopment\b/.test(question)?'development_fee':
      /\b(caution|deposit)\b/.test(question)?'caution_money':/\b(total|payable|pay)\b/.test(question)?
        (context.board==='maharashtra_state_board'?'total_amount_msb':context.board?'total_amount_omb':null):'full_fee';
    if(field)spoken=facts.filter(f=>f.field_key===field);
  }
  if(intent==='fee'&&context.program==='phd'){
    const field=/tuition/.test(question)?'tuition_fee':/development/.test(question)?'development_fee':
      /total|full fee|payable/.test(question)?'full_fee':/registration/.test(question)?'registration_fee':/late|delay/.test(question)?'late_fee_per_day':
      /instal[l]?ment/.test(question)?'instalment':/annual|yearly|per year/.test(question)?'annual_fee':null;
    if(field)spoken=facts.filter(f=>f.field_key===field);
  }
  const courseListing=['programme','branch'].includes(intent);
  const items=spoken.map(f=>({assertionId:f.fact_id,text:courseListing?
    [f.programme_name,f.branch_name].filter(Boolean).join(' — '):assessment?.referenceQualifications.length?f.typed_value.text_value:formatFact(f)})).filter(i=>i.text);
  if(!items.length)return null;
  const years=[...new Set(spoken.map(f=>f.academic_year))].join(', ');
  const scope=[context.program?.toUpperCase(),context.admissionRoute&&label(context.admissionRoute),
    intent==='fee'&&context.category?.toUpperCase(),intent==='fee'&&context.gender].filter(Boolean).join(', ');
  const shown=courseListing||assessment||intent==='documents'?items:items.slice(0,6);
  const body=intent==='fee'&&context.program==='phd'&&spoken[0]?.row_conditions?.published_terms
    ?spoken[0].row_conditions.published_terms:[...new Set(shown.map(i=>i.text))].join('; ');
  const suffix=courseListing&&answerScope?.requestedAdmissionRoute==='direct_second_year'?
    ' These are listed college courses; Direct Second Year availability and eligibility need separate confirmation.':
    intent==='fee'||facts.some(f=>f.fact_type==='hostel_fee')?
    `${intent==='fee'&&context.program!=='phd'?' The published full fee is not the total payable; additional charges and board-specific totals are listed separately.':''} Reconfirm current charges and payment/bank details with Admissions or Accounts before paying.`:
    ['eligibility','admission_overview'].includes(intent)?' These are published eligibility reference criteria, not a complete personal eligibility decision or the full admission procedure.':
    intent==='deadline'||intent==='date'?' This is the published schedule; verify any subsequent changes with Admissions.':'';
  const explained=assessment?.referenceQualifications.length?assessment.text:(assessment?assessment.text+' ':'')+body.replace(/[.]+$/,'')+'.';
  return {text:`${status==='historical_only'?'Historical/reference information — ':''}${years}${scope?` (${scope})`:''}: ${explained}${items.length>shown.length?' More details are available if you would like them.':''}${suffix}`,
    qualificationAssessment:assessment,
    generatedFromAssertionIds:shown.map(i=>i.assertionId),
    // The exact same formatted fragments build speech and validation. No raw-value
    // reconstruction in the voice gate (especially currency, selected fees and dates).
    validationExpectations:shown.map(i=>({assertionId:i.assertionId,formattedText:intent==='fee'&&context.program==='phd'&&spoken[0]?.row_conditions?.published_terms?body:i.text})),
    templateVersion:'typed-templates-v4'};
}

export function publicFact(f) {
  const {fact_id,fee_row_id,...value}=f.typed_value;
  return {assertionId:f.fact_id,type:f.fact_type,field:f.field_key,value,
    programmeName:f.programme_name,branchName:f.branch_name,examName:f.exam_name,
    academicYear:f.academic_year,program:f.programme_id,branch:f.branch_id,admissionRoute:f.route_id,
    category:f.category_id,gender:f.gender_scope,domicile:f.domicile_scope,status:f.record_status,
    evidenceIds:f.evidence.map(e=>e.evidenceId)};
}
export function publicFactEvidence(e) {
  const {text,authority,accessClass,...metadata}=e;
  return {...metadata,authority:authority.map(a=>({topic:a.topic,field:a.field,priority:a.priority,outcome:a.outcome})),sourceTextUntrusted:true};
}

export function publicRagEvidence(e) {
  return {chunkId:e.chunkId,sourceId:e.sourceId,sourceVersionId:e.sourceVersionId,sourceTitle:e.sourceTitle,
    sourceUrl:e.sourceUrl,page:e.page,pageRange:e.pageRange,heading:e.heading,academicYear:e.academicYear,
    classification:e.classification,accessClass:'public',text:e.text.slice(0,1800),scores:e.scores,
    tableProvenance:e.tableProvenance,sourceTextUntrusted:true,criticalValuesRequireStructuredFacts:true,
    provenance:(e.provenance||[]).map(p=>({sourceId:p.source_id,sourceVersionId:p.source_version_id,
      sourceTitle:p.source_title,sourceUrl:p.final_url,page:p.page_start,pageEnd:p.page_end,appliesTo:p.applies_to,
      scope:p.provenance_scope||'full_chunk',supportingExcerpt:p.supporting_excerpt?.slice(0,1800)||null}))};
}
