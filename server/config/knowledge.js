export const DEFAULT_ACTIVE_ACADEMIC_YEAR = '2026-27';
export const DEFAULT_KNOWLEDGE_EMBEDDING_MODEL = 'gemini-embedding-2';
export const DEFAULT_KNOWLEDGE_EMBEDDING_DIMENSION = 768;
export const KNOWLEDGE_SCHEMA = 'knowledge';

const ACADEMIC_YEAR_PATTERN = /^\d{4}-\d{2}$/;

export function isValidAcademicYear(value) {
  if (!ACADEMIC_YEAR_PATTERN.test(value || '')) return false;
  const [startYear, endYearSuffix] = value.split('-');
  return String(Number(startYear) + 1).slice(-2) === endYearSuffix;
}

export function getKnowledgeConfig({ env = process.env } = {}) {
  const activeAcademicYear = (env.ACTIVE_ACADEMIC_YEAR || DEFAULT_ACTIVE_ACADEMIC_YEAR).trim();
  if (!isValidAcademicYear(activeAcademicYear)) {
    throw new Error('ACTIVE_ACADEMIC_YEAR must use a consecutive YYYY-YY value, for example 2026-27.');
  }

  const databaseUrl = (env.KNOWLEDGE_DATABASE_URL || '').trim();
  const embeddingModel = (env.KNOWLEDGE_EMBEDDING_MODEL || DEFAULT_KNOWLEDGE_EMBEDDING_MODEL).trim();
  const embeddingDimension = Number(env.KNOWLEDGE_EMBEDDING_DIMENSION || DEFAULT_KNOWLEDGE_EMBEDDING_DIMENSION);
  if (!Number.isInteger(embeddingDimension) || embeddingDimension < 128 || embeddingDimension > 3072) {
    throw new Error('KNOWLEDGE_EMBEDDING_DIMENSION must be an integer from 128 to 3072.');
  }

  return {
    configured: Boolean(databaseUrl),
    databaseUrl,
    schema: KNOWLEDGE_SCHEMA,
    activeAcademicYear,
    embeddingModel,
    embeddingDimension
  };
}

export function getPublicKnowledgeConfig(options) {
  const { databaseUrl: _databaseUrl, ...publicConfig } = getKnowledgeConfig(options);
  return publicConfig;
}

