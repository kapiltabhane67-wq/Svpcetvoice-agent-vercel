import { canonicalBranch } from '../rag/chunker.js';

export const SERVICE_VERSION='education-role-knowledge-v4';
export const RESULT_STATES=Object.freeze(['ok','needs_clarification','not_found','historical_only',
  'low_confidence','conflict','service_unavailable','restricted']);
export const CATEGORY_GROUPS=Object.freeze({open:'open_oms',oms:'open_oms',obc:'obc_ebc',ebc:'obc_ebc',
  sc:'sc_st',st:'sc_st',vj:'vj_nt_sbc',nt:'vj_nt_sbc',sbc:'vj_nt_sbc',tfws:'tfws'});
export const databaseBranch=context=>context.branch && context.program ? `${context.program}_${canonicalBranch(context.branch)}` : null;

export function planKnowledgeRoute(question,normalization) {
  const c=normalization.updatedContext;
  let intent=normalization.intent;
  const text=question.toLowerCase();
  const hostel=/\b(hostel|hostels|mess|boarding)\b/.test(text);
  const pet=/\bpet\b/.test(text) || c.program==='phd'&&/entrance test/.test(text) || c.entranceExam==='svpcet_pet'&&intent==='pet';
  const numeric=/\b(exact|number|how many|marks|questions|duration|minutes|percentage|negative marking|credits|slides|hours)\b/.test(text);
  const narrative=/\b(explain|describe|pattern|procedure|rules|facilities|regulations|seminar|coursework)\b/.test(text);
  const vacancy=/\b(vacancy|vacancies|available seats|seats available|remaining seats)\b/.test(text);
  const independentTopic=/\b(transport|bus|buses)\b/.test(text)?'transport':
    /\b(placements?|recruiters?|internships?|salary package)\b/.test(text)?'placements':null;
  let route='structured', types=[];
  // B.Voc has a user-confirmed discontinued-admissions status, not a current
  // typed intake or eligibility table. Route status and availability questions
  // to the cited RAG source instead of asking the user to repeat the programme.
  const bvocDocumentQuery=c.program==='bvoc'&&intent==='documents';
  const bvocStatus=c.program==='bvoc'&&!numeric&&
    ['admission_process','admission_overview','eligibility','intake','programme'].includes(intent)&&
    (intent==='eligibility'||/\b(admission|admissions|eligibility|eligible|accepting|apply|intake|available|discontinued|stopped|offered|programme|program)\b/.test(text));
  if(bvocDocumentQuery)route='rag';
  else if(bvocStatus) { intent='admission_process'; route='rag'; }
  if(independentTopic && intent!=='contact') {
    intent=independentTopic;
    // No typed transport charge/placement metric exists yet. Never substitute
    // tuition or a generic placement paragraph for a requested exact value.
    route=numeric||/\b(fees?|cost|charges|salary|package|highest|average|percentage)\b/.test(text)?'structured':'rag';
  } else if(hostel) {
    intent='hostel';
    types=/\b(fees?|cost|charges|deposit|rent)\b/.test(text)?['hostel_fee']:
      /\b(capacity|beds|rooms|how many)\b/.test(text)?['hostel_capacity']:[];
    route=types.length?'structured':'rag';
  } else if(pet && !['date','deadline','eligibility'].includes(intent)) {
    intent='pet';types=['pet_exam_pattern','phd_regulation'];
    route=numeric?(narrative?'hybrid':'structured'):'rag';
  } else if(vacancy) {
    types=c.program==='phd'?['phd_vacancy']:[];intent='intake';
  } else if(c.program==='phd'&&numeric&&intent==='phd') {
    types=['phd_regulation'];route=/\b(explain|describe)\b/.test(text)?'hybrid':'structured';
  } else switch(intent) {
    case 'fee':types=['fee_component'];break;
    case 'eligibility':case 'admission_overview':types=['eligibility_rule','entrance_exam_requirement'];break;
    case 'entrance_exam':types=['entrance_exam_requirement'];break;
    case 'intake':types=['sanctioned_intake'];break;
    case 'programme_code':types=['programme_code'];break;
    case 'documents':types=['required_document'];break;
    case 'date':case 'deadline':types=['admission_date'];break;
    case 'contact':types=['contact_point'];break;
    case 'duration':types=['programme_duration'];break;
    case 'cutoff':types=['cutoff'];break;
    case 'phd':case 'admission_process':case 'scholarship':case 'hostel':case 'college_overview':
    case 'placements':case 'transport':case 'facilities':route='rag';break;
    case 'programme':case 'branch':types=['sanctioned_intake'];break;
    // Application/callback queries have no side effects in this knowledge service.
    default:break;
  }
  const missing=[...normalization.missing];
  if(independentTopic&&intent!=='contact')missing.splice(0);
  if(hostel)missing.splice(0); // Hostel facts have independent scope, not a programme fee.
  if(intent==='scholarship'&&/\b(procedure|process|how to apply)\b/.test(text)&&!c.program) {
    const at=missing.indexOf('program');if(at>=0)missing.splice(at,1);
  }
  if(vacancy && c.program==='phd')missing.splice(0);
  if(['programme_code','duration','cutoff'].includes(intent)&&!c.program&&!missing.includes('program'))missing.push('program');
  if(intent==='programme_code'&&['btech','mtech'].includes(c.program)&&!c.branch)missing.push('branch');
  if(intent==='fee'&&/\b(total|payable|pay|including everything)\b/.test(text)
      &&['btech','bba','bca'].includes(c.program)&&!c.board)missing.push('board');
  const conflictTopics=[];
  if(intent==='fee'&&c.program==='btech'&&c.admissionRoute==='direct_second_year'&&c.category==='tfws')conflictTopics.push('dsy_fee');
  if(intent==='programme_code'&&['bba','bca'].includes(c.program))conflictTopics.push('programme_code');
  if(['documents','entrance_exam','eligibility','admission_overview'].includes(intent)&&c.program==='bba')conflictTopics.push('bba_entrance_documents');
  if(vacancy&&c.program==='phd')conflictTopics.push('phd_vacancy');
  if(['date','deadline'].includes(intent)&&pet)conflictTopics.push('phd_pet_dates');
  const requiredValueField=pet&&numeric?(/negative marking/.test(text)?'negative_marking':
    /qualifying|pass percentage/.test(text)?'qualifying_percentage':/questions/.test(text)?'total_questions':
    /duration|minutes/.test(text)?'duration_minutes':/marks/.test(text)?'total_marks':null):null;
  const fieldTerms=c.program==='phd'&&numeric&&!pet&&!vacancy?
    [...text.matchAll(/\b(credits?|slides?|hours?|duration|marks|percentage)\b/g)].map(m=>m[1].replace(/s$/,'')):[];
  return {route,intent,types,missing:[...new Set(missing)],conflictTopics,vacancy,requiredValueField,fieldTerms,bvocDocumentQuery,bvocStatus,
    isolatedScope:hostel||intent==='contact', question:text,
    requiresExact:numeric || route!=='rag'};
}

export function clarificationFor(missing,ambiguities=[]) {
  if(ambiguities.length) {
    const a=ambiguities[0];
    return `Please clarify ${a.dimension}: ${a.candidates?.map(c=>c.replaceAll('_',' ')).join(' or ') || 'which option did you mean'}?`;
  }
  return ({program:'Which programme are you asking about?',admissionRoute:'First Year or Direct Second Year admission?',
    category:'Which applicant category are you asking about?',gender:'Is the fee enquiry for a girl or a boy?',
    branch:'Which branch or specialization?',board:'Maharashtra State Board or another board?',
    academicYear:'Which academic year?',topic:'Which topic would you like to ask about?'})[missing[0]] || 'Could you clarify your question?';
}
