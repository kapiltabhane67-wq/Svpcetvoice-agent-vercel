import { neon, neonConfig } from '@neondatabase/serverless';
import { Agent, fetch as undiciFetch } from 'undici';

// Use undici's own fetch so the undici Agent below is always compatible.
// Node's built-in fetch rejects an Agent from a different undici version (Node 26+).
neonConfig.fetchFunction = undiciFetch;
import { getKnowledgeConfig } from '../config/knowledge.js';

let cachedClient;
let cachedDatabaseUrl;
// Retain the HTTPS connection across normal spoken replies/pauses rather than
// paying connection setup again on the next turn. This is not a keep-warm poll.
const knowledgeDispatcher=new Agent({keepAliveTimeout:60000,keepAliveMaxTimeout:60000,connections:4});

export function getKnowledgeDatabase({ env = process.env } = {}) {
  const config = getKnowledgeConfig({ env });
  if (!config.configured) {
    throw new Error('KNOWLEDGE_DATABASE_URL is not configured.');
  }

  if (!cachedClient || cachedDatabaseUrl !== config.databaseUrl) {
    cachedClient = neon(config.databaseUrl,{fetchOptions:{dispatcher:knowledgeDispatcher}});
    cachedDatabaseUrl = config.databaseUrl;
  }

  return cachedClient;
}

function firstRow(result) {
  if (Array.isArray(result)) return result[0];
  return result?.rows?.[0];
}

export async function knowledgeDatabaseHealth({ env = process.env, query } = {}) {
  let config;
  try {
    config = getKnowledgeConfig({ env });
  } catch (error) {
    return {
      configured: false,
      connected: false,
      ready: false,
      status: 'service_unavailable',
      code: 'KNOWLEDGE_CONFIGURATION_INVALID',
      reason: error.message
    };
  }

  if (!config.configured) {
    return {
      configured: false,
      connected: false,
      ready: false,
      status: 'service_unavailable',
      code: 'KNOWLEDGE_DATABASE_NOT_CONFIGURED',
      reason: 'KNOWLEDGE_DATABASE_URL is not configured.',
      activeAcademicYear: config.activeAcademicYear,
      embeddingModel: config.embeddingModel
    };
  }

  const database = query || getKnowledgeDatabase({ env });
  try {
    const result = await database.query(`
      SELECT
        (SELECT extversion FROM pg_extension WHERE extname = 'vector') AS vector_version,
        (SELECT value FROM knowledge.settings WHERE key = 'active_academic_year') AS active_academic_year,
        (SELECT value FROM knowledge.settings WHERE key = 'embedding_model') AS embedding_model
    `);
    const row = firstRow(result) || {};
    const settingsMatch = row.active_academic_year === config.activeAcademicYear
      && row.embedding_model === config.embeddingModel;

    return {
      configured: true,
      connected: true,
      ready: Boolean(row.vector_version && settingsMatch),
      status: row.vector_version && settingsMatch ? 'ok' : 'service_unavailable',
      code: row.vector_version && settingsMatch ? 'KNOWLEDGE_DATABASE_READY' : 'KNOWLEDGE_SETTINGS_MISMATCH',
      reason: row.vector_version && settingsMatch
        ? undefined
        : 'Knowledge migrations or configured settings are not current.',
      activeAcademicYear: row.active_academic_year || config.activeAcademicYear,
      embeddingModel: row.embedding_model || config.embeddingModel,
      vectorVersion: row.vector_version || null
    };
  } catch (_error) {
    return {
      configured: true,
      connected: false,
      ready: false,
      status: 'service_unavailable',
      code: 'KNOWLEDGE_DATABASE_UNAVAILABLE',
      reason: 'Knowledge database is unavailable or has not been migrated.',
      activeAcademicYear: config.activeAcademicYear,
      embeddingModel: config.embeddingModel
    };
  }
}
