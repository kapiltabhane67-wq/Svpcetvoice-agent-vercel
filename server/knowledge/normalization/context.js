import { getKnowledgeConfig, isValidAcademicYear } from '../../config/knowledge.js';

export const CONTEXT_FIELDS = Object.freeze([
  'program',
  'admissionRoute',
  'branch',
  'category',
  'gender',
  'domicile',
  'board',
  'candidateType',
  'qualification',
  'academicYear',
  'entranceExam',
  'lastIntent'
]);

export function getConfiguredAcademicYear({ env = process.env } = {}) {
  return getKnowledgeConfig({ env }).activeAcademicYear;
}

export async function loadActiveAcademicYear({ query, env = process.env } = {}) {
  const configured = getConfiguredAcademicYear({ env });
  if (!query) return configured;
  try {
    const result = await query.query(
      "SELECT value FROM knowledge.settings WHERE key = 'active_academic_year'"
    );
    const rows = Array.isArray(result) ? result : (result?.rows || []);
    const databaseYear = rows[0]?.value;
    return isValidAcademicYear(databaseYear) ? databaseYear : configured;
  } catch (_error) {
    return configured;
  }
}

export function createConversationContext({
  activeAcademicYear,
  env = process.env,
  initial = {}
} = {}) {
  const academicYear = activeAcademicYear || getConfiguredAcademicYear({ env });
  if (!isValidAcademicYear(academicYear)) {
    throw new Error('Conversation context requires a consecutive YYYY-YY academic year.');
  }
  const acceptedInitial = Object.fromEntries(
    Object.entries(initial).filter(([key]) => new Set(CONTEXT_FIELDS).has(key))
  );
  if (acceptedInitial.academicYear && !isValidAcademicYear(acceptedInitial.academicYear)) {
    throw new Error('Conversation context contains an invalid academic year.');
  }
  return {
    program: null,
    admissionRoute: null,
    branch: null,
    category: null,
    gender: null,
    domicile: null,
    board: null,
    candidateType: null,
    qualification: null,
    academicYear,
    entranceExam: null,
    lastIntent: null,
    ...acceptedInitial
  };
}

export function resetConversationContext(context, activeAcademicYear = context?.academicYear) {
  return createConversationContext({ activeAcademicYear });
}

export function applyContextUpdates(context, resolved, definitions = {}, { correction = false } = {}) {
  const updated = { ...context };
  const changes = [];
  const clear = (field, reason) => {
    if (updated[field] == null) return;
    changes.push({ field, from: updated[field], to: null, reason });
    updated[field] = null;
  };
  const set = (field, value, reason) => {
    if (value == null || updated[field] === value) return;
    changes.push({ field, from: updated[field], to: value, reason });
    updated[field] = value;
  };

  if (resolved.program && resolved.program !== updated.program) {
    clear('branch', 'programme_changed');
    clear('admissionRoute', 'programme_changed');
    clear('entranceExam', 'programme_changed');
    set('program', resolved.program, correction ? 'correction' : 'explicit');
  }

  if (resolved.branch) {
    const branchDefinition = definitions.branch;
    const allowed = new Set(branchDefinition?.programmes || []);
    const inferredProgramme = branchDefinition?.defaultProgramme || null;
    if (!resolved.program && inferredProgramme && (!updated.program || !allowed.has(updated.program))) {
      if (updated.program !== inferredProgramme) {
        clear('admissionRoute', 'branch_implied_programme_changed');
        clear('entranceExam', 'branch_implied_programme_changed');
        set('program', inferredProgramme, 'inferred_from_branch');
      }
    }
    set('branch', resolved.branch, correction ? 'correction' : 'explicit');
  }

  if (resolved.admissionRoute) {
    const routeDefinition = definitions.admissionRoute;
    const inferredProgramme = routeDefinition?.defaultProgramme || null;
    if (!resolved.program && inferredProgramme && updated.program !== inferredProgramme) {
      clear('branch', 'route_implied_programme_changed');
      clear('entranceExam', 'route_implied_programme_changed');
      set('program', inferredProgramme, 'inferred_from_admission_route');
    }
    set('admissionRoute', resolved.admissionRoute, correction ? 'correction' : 'explicit');
  }

  for (const field of ['category', 'gender', 'domicile', 'board', 'candidateType', 'qualification', 'entranceExam', 'academicYear']) {
    if (resolved[field] != null) set(field, resolved[field], correction ? 'correction' : 'explicit');
  }

  return { updatedContext: updated, changes };
}
