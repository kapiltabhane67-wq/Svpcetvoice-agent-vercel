import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_ACTIVE_ACADEMIC_YEAR,
  getKnowledgeConfig,
  getPublicKnowledgeConfig,
  isValidAcademicYear
} from '../../server/config/knowledge.js';
import { knowledgeDatabaseHealth } from '../../server/db/knowledge.js';

test('knowledge configuration is isolated and safe to expose', () => {
  const env = {
    KNOWLEDGE_DATABASE_URL: 'postgresql://secret.example/database',
    ACTIVE_ACADEMIC_YEAR: '2026-27',
    KNOWLEDGE_EMBEDDING_MODEL: 'test-embedding-model'
  };

  assert.equal(getKnowledgeConfig({ env }).databaseUrl, env.KNOWLEDGE_DATABASE_URL);
  assert.equal(getPublicKnowledgeConfig({ env }).databaseUrl, undefined);
  assert.equal(getPublicKnowledgeConfig({ env }).activeAcademicYear, '2026-27');
});

test('academic year validation requires a consecutive YYYY-YY range', () => {
  assert.equal(isValidAcademicYear(DEFAULT_ACTIVE_ACADEMIC_YEAR), true);
  assert.equal(isValidAcademicYear('2026-28'), false);
  assert.throws(
    () => getKnowledgeConfig({ env: { ACTIVE_ACADEMIC_YEAR: '2026-28' } }),
    /consecutive YYYY-YY/
  );
});

test('missing knowledge database reports an explicit non-ready state', async () => {
  const health = await knowledgeDatabaseHealth({ env: {} });
  assert.equal(health.ready, false);
  assert.equal(health.status, 'service_unavailable');
  assert.equal(health.code, 'KNOWLEDGE_DATABASE_NOT_CONFIGURED');
});

test('migrated matching database reports ready without exposing credentials', async () => {
  const health = await knowledgeDatabaseHealth({
    env: {
      KNOWLEDGE_DATABASE_URL: 'postgresql://must-not-leak.example/database',
      ACTIVE_ACADEMIC_YEAR: '2026-27',
      KNOWLEDGE_EMBEDDING_MODEL: 'gemini-embedding-2'
    },
    query: {
      async query() {
        return [{
          vector_version: '0.8.0',
          active_academic_year: '2026-27',
          embedding_model: 'gemini-embedding-2'
        }];
      }
    }
  });

  assert.equal(health.ready, true);
  assert.equal(health.status, 'ok');
  assert.equal(JSON.stringify(health).includes('must-not-leak'), false);
});
