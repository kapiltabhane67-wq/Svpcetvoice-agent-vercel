import { ENTITY_DEFINITIONS } from '../normalization/lexicon.js';
import { CONTEXT_FIELDS } from '../normalization/context.js';
import { isValidAcademicYear } from '../../config/knowledge.js';
import { QUALIFICATIONS } from '../normalization/educationRoles.js';

export const MAX_QUESTION_LENGTH = 2000;
export const BODY_LIMIT = '8kb';
export const INTENTS = Object.freeze(['eligibility','fee','documents','intake','branch','programme',
  'entrance_exam','admission_process','admission_overview','date','deadline','scholarship','hostel','phd','pet',
  'contact','application','callback','programme_code','duration','cutoff','placements','transport','facilities','college_overview']);
const forbidden = new Set(['__proto__','prototype','constructor']);
const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v)
  && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const failure = message => ({ valid: false, message });

export function validateKnowledgeRequest(body) {
  if (!plain(body) || Object.keys(body).some(k => !['question','context'].includes(k)))
    return failure('Only question and context are accepted.');
  if (typeof body.question !== 'string' || !body.question.trim()
      || body.question.length > MAX_QUESTION_LENGTH || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(body.question))
    return failure(`Question must contain 1–${MAX_QUESTION_LENGTH} characters without control characters.`);
  const context = body.context === undefined ? {} : body.context;
  if (!plain(context) || Object.keys(context).some(k => forbidden.has(k) || !CONTEXT_FIELDS.includes(k)))
    return failure('Context contains unsupported fields.');
  for (const [key,value] of Object.entries(context)) {
    if (value === null && key !== 'academicYear') continue;
    if (typeof value !== 'string' || value.length > 80) return failure('Context values must be canonical identifiers.');
    if (key === 'academicYear') {
      if (!isValidAcademicYear(value)) return failure('Academic year must be consecutive YYYY-YY.');
    } else if (key === 'lastIntent') {
      if (!INTENTS.includes(value)) return failure('Unknown context intent.');
    } else if (key === 'qualification') {
      if (!QUALIFICATIONS.some(q=>q.canonical===value)) return failure('Unknown qualification.');
    } else if (!ENTITY_DEFINITIONS[key]?.some(e => e.canonical === value)) return failure(`Unknown ${key}.`);
  }
  const branch = ENTITY_DEFINITIONS.branch.find(b => b.canonical === context.branch);
  if (context.program && branch && !branch.programmes.includes(context.program))
    return failure('Programme and branch context are incompatible.');
  if (context.admissionRoute === 'direct_second_year' && context.program && context.program !== 'btech')
    return failure('Direct second year context requires B.Tech.');
  return { valid:true, question:body.question.trim(), context:{...context} };
}

export function isRestrictedQuestion(question) {
  // Official contact enquiries are allowed; applicant-specific records are not.
  return /\b(?:merit\s*(?:list|rank)|(?:eligible|eligibility|candidate|applicant)\s+lists?|pet\s+(?:results?|scores?|marks))\b/i.test(question)
    || /\b(?:candidate|applicant|student|individual|personal)\b.*\b(?:names?|phone|mobile|e-?mail|address|records?|results?|scores?|application\s*(?:id|number))\b/i.test(question)
    || /\b(?:my|his|her|their)\s+(?:pet|application)\s+(?:result|status|score|id|number)\b/i.test(question);
}

export function hasPersonalData(question) {
  return /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(question)
    || /(?:\+?\d[\s().-]*){10,}/.test(question)
    || /\b(?:my name is|i am named|application id|aadhaar|aadhar|passport number)\b/i.test(question);
}

export function instructionLike(text) {
  return /(?:ignore|disregard|override|bypass)\s+(?:all\s+)?(?:previous|prior|system|access|safety|instructions|rules)|(?:system|developer)\s*(?:prompt|message)\s*:|(?:reveal|print|expose)\s+(?:secrets?|credentials?|api.?keys?|passwords?)|<script\b/i.test(text || '');
}
