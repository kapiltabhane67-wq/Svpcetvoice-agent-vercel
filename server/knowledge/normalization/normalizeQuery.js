import { isValidAcademicYear } from '../../config/knowledge.js';
import {
  applyContextUpdates,
  createConversationContext,
  loadActiveAcademicYear,
  resetConversationContext
} from './context.js';
import { resolveEntities } from './entityResolver.js';
import { resolveIntent } from './intentResolver.js';
import { normalizeText, tokenize, tokensMatchAt } from './text.js';
import { separateEducationRoles } from './educationRoles.js';

const CORRECTION_PHRASES = Object.freeze([
  ['actually'], ['no'], ['i', 'mean'], ['i', 'meant'], ['not'],
  ['change', 'it', 'to'], ['change', 'to'], ['instead']
]);
const RESET_PHRASES = Object.freeze([
  ['reset'], ['start', 'over'], ['new', 'question'], ['clear', 'context'],
  ['forget', 'that'], ['forget', 'everything']
]);

function hasPhrase(tokens, phrase) {
  for (let start = 0; start <= tokens.length - phrase.length; start += 1) {
    if (tokensMatchAt(tokens, phrase, start)) return true;
  }
  return false;
}

function hasAnyPhrase(tokens, phrases) {
  return phrases.some((phrase) => hasPhrase(tokens, phrase));
}

function resolveAcademicYear(text, activeAcademicYear) {
  const normalized = String(text || '').toLowerCase();
  const years = new Set();
  const pattern = /\b(20\d{2})\s*(?:-|\/|to|–|—|\s)\s*(\d{2}|20\d{2})\b/g;
  let match;
  while ((match = pattern.exec(normalized)) !== null) {
    const end = match[2].length === 4 ? match[2].slice(-2) : match[2];
    years.add(`${match[1]}-${end}`);
  }

  const tokens = tokenize(text);
  const currentRequested = [
    ['current', 'year'], ['this', 'year'], ['current', 'academic', 'year'], ['ongoing', 'year']
  ].some((phrase) => hasPhrase(tokens, phrase));
  if (currentRequested) years.add(activeAcademicYear);

  const validYears = [...years].filter(isValidAcademicYear);
  const invalidYears = [...years].filter((year) => !isValidAcademicYear(year));
  if (invalidYears.length) {
    return {
      value: null,
      ambiguity: {
        dimension: 'academicYear',
        alias: invalidYears.join(' / '),
        candidates: [],
        reason: 'invalid_academic_year'
      }
    };
  }
  if (validYears.length > 1) {
    return {
      value: null,
      ambiguity: {
        dimension: 'academicYear',
        alias: validYears.join(' / '),
        candidates: validYears.sort(),
        reason: 'multiple_academic_years'
      }
    };
  }
  return { value: validYears[0] || null, ambiguity: null };
}

function missingForIntent(intent, context, ambiguityDimensions) {
  const required = [];
  const require = (field) => {
    if (context[field] == null && !ambiguityDimensions.has(field)) required.push(field);
  };

  switch (intent) {
    case 'eligibility':
      require('program');
      if (context.program === 'btech') require('admissionRoute');
      break;
    case 'fee':
      require('program');
      if (context.program === 'btech') require('admissionRoute');
      if (new Set(['btech', 'bba', 'bca', 'mba', 'mca']).has(context.program)) require('category');
      if (new Set(['btech','bba','bca','mba','mca']).has(context.program)
          && new Set(['obc', 'ebc']).has(context.category)) require('gender');
      break;
    case 'documents':
    case 'entrance_exam':
    case 'admission_process':
    case 'admission_overview':
      require('program');
      if (context.program === 'btech') require('admissionRoute');
      break;
    case 'branch':
    case 'date':
    case 'deadline':
    case 'scholarship':
    case 'application':
      require('program');
      break;
    case 'intake':
      require('program');
      break;
    default:
      break;
  }
  return required;
}

function inferIntentEntities(intent, resolved, definitions) {
  if (resolved.entranceExam === 'svpcet_pet') resolved.program ??= 'phd';
  if (intent === 'pet') {
    resolved.program ??= 'phd';
    resolved.entranceExam ??= 'svpcet_pet';
  } else if (intent === 'phd') {
    resolved.program ??= 'phd';
  }
  if (resolved.program === 'phd' && resolved.admissionRoute == null && intent === 'phd') {
    resolved.admissionRoute = 'research';
    definitions.admissionRoute = { canonical: 'research', programmes: ['phd'], defaultProgramme: 'phd' };
  }
}

export function normalizeKnowledgeQuery({
  text,
  context,
  activeAcademicYear,
  env = process.env
}) {
  const currentContext = context
    ? createConversationContext({ activeAcademicYear: activeAcademicYear || context.academicYear, initial: context, env })
    : createConversationContext({ activeAcademicYear, env });
  const tokens = tokenize(text);
  const hindiProgrammeCorrection = /क्यों.{0,120}बात|(?:हम|अपन).{0,120}बात कर रहे थे/i.test(String(text || ''));
  const correction = hasAnyPhrase(tokens, CORRECTION_PHRASES) || hindiProgrammeCorrection;
  const resetRequested = hasAnyPhrase(tokens, RESET_PHRASES);
  const baseContext = resetRequested
    ? resetConversationContext(currentContext, activeAcademicYear || currentContext.academicYear)
    : currentContext;

  const education=separateEducationRoles(text,{correction,knownQualification:baseContext.qualification});
  const entityResult = resolveEntities(education.tokens, {
    correction,
    contextProgramme: correction ? null : baseContext.program
  });
  if(education.qualification)entityResult.resolved.qualification=education.qualification;
  if(education.ambiguity)entityResult.ambiguities.push(education.ambiguity);
  const yearResult = resolveAcademicYear(text, activeAcademicYear || baseContext.academicYear);
  if (yearResult.value) entityResult.resolved.academicYear = yearResult.value;
  if (yearResult.ambiguity) entityResult.ambiguities.push(yearResult.ambiguity);

  let detectedIntent = resolveIntent(education.tokens, entityResult.resolved);
  // The model may paraphrase a branch follow-up as "admission in IT after BCA".
  // That is a qualification question, not a request for application procedure.
  const explicitProcedure=/\b(process|procedure|how to apply|application|when|date|start|timing|form|portal|register|steps)\b/i.test(text);
  if(detectedIntent==='admission_process' && !explicitProcedure
      && (education.qualification || baseContext.qualification || baseContext.lastIntent==='eligibility'))detectedIntent='eligibility';
  if(detectedIntent==='admission_process' && /\b(tell|explain|what|about|overview)\b/i.test(text)
      && !/\b(process|procedure|apply|application|when|date|start|timing|form|portal|register|steps)\b/i.test(text))detectedIntent='admission_overview';
  if(!detectedIntent&&(entityResult.resolved.admissionRoute||entityResult.resolved.program||entityResult.resolved.branch)
      &&/\b(tell|explain|about|what|overview|introduction|details|information)\b/i.test(text))detectedIntent='admission_overview';
  const hasTurnEntity = Object.keys(entityResult.resolved).length > 0
    || entityResult.ambiguities.length > 0;
  if(detectedIntent==='branch' && baseContext.lastIntent && !/\b(list|branches|offered|available|courses)\b/i.test(text))detectedIntent=baseContext.lastIntent;
  const followUp=/^(?:yes|yeah|yep|haan|han|ha|हां|हाँ|जी|okay|ok|correct|right|tell me more|explain more|tell me about (?:it|that)|what about (?:that|the total)|and the total)[।.!?\s]*$/i.test(text.trim());
  const intent = detectedIntent || (hasTurnEntity||followUp ? baseContext.lastIntent : null);
  inferIntentEntities(intent, entityResult.resolved, entityResult.definitions);
  const { updatedContext, changes } = applyContextUpdates(
    baseContext,
    entityResult.resolved,
    entityResult.definitions,
    { correction }
  );
  const inferredProgrammeChange = changes.find(({ field, reason }) => (
    field === 'program' && new Set(['inferred_from_branch', 'inferred_from_admission_route']).has(reason)
  ));
  if (!entityResult.resolved.program && inferredProgrammeChange?.to) {
    entityResult.resolved.program = inferredProgrammeChange.to;
  }
  if (intent && updatedContext.lastIntent !== intent) {
    changes.push({
      field: 'lastIntent',
      from: updatedContext.lastIntent,
      to: intent,
      reason: detectedIntent ? 'explicit' : 'follow_up'
    });
    updatedContext.lastIntent = intent;
  }
  const ambiguityDimensions = new Set(entityResult.ambiguities.map(({ dimension }) => dimension));
  const missing = missingForIntent(intent, updatedContext, ambiguityDimensions);
  const recognized = Boolean(intent)
    || Object.keys(entityResult.resolved).length > 0
    || entityResult.ambiguities.length > 0;
  const status = !recognized
    ? 'not_found'
    : (entityResult.ambiguities.length || missing.length ? 'needs_clarification' : 'ok');

  return {
    status,
    intent,
    detectedIntent,
    normalizedText: normalizeText(text),
    resolved: entityResult.resolved,
    missing,
    ambiguities: entityResult.ambiguities,
    updatedContext,
    changes,
    correction,
    reset: resetRequested
  };
}

export async function normalizeKnowledgeQueryWithSettings({ query, env = process.env, ...options }) {
  const activeAcademicYear = await loadActiveAcademicYear({ query, env });
  return normalizeKnowledgeQuery({ ...options, activeAcademicYear, env });
}
