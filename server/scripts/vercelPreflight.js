import { getKnowledgeConfig } from '../config/knowledge.js';

if (process.env.VERCEL) {
  const config = getKnowledgeConfig();
  const required = ['GEMINI_API_KEY', 'DATABASE_URL', 'KNOWLEDGE_DATABASE_URL'];
  const missing = required.filter(name => !process.env[name]?.trim());
  const issues = [];
  if (config.embeddingModel !== 'gemini-embedding-2') issues.push('KNOWLEDGE_EMBEDDING_MODEL must be gemini-embedding-2.');
  if (config.embeddingDimension !== 768) issues.push('KNOWLEDGE_EMBEDDING_DIMENSION must be 768 to match the existing vector database.');
  if (missing.length) issues.push(`Missing required Vercel environment variables: ${missing.join(', ')}.`);
  if (issues.length) {
    console.error('Vercel deployment preflight failed:');
    for (const issue of issues) console.error(`- ${issue}`);
    process.exitCode = 1;
  } else {
    console.log('Vercel deployment preflight passed (Gemini Embedding 2, 768 dimensions, Postgres).');
  }
}
