import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { getKnowledgeDatabase } from '../db/knowledge.js';
import { indexRagCorpus } from '../knowledge/rag/indexer.js';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(scriptDirectory, '..', '.env') });
const sourceIds = process.argv.slice(2)
  .filter((argument) => argument.startsWith('--source-id='))
  .map((argument) => argument.slice('--source-id='.length));

const report = await indexRagCorpus(getKnowledgeDatabase(), {
  sourceIds,
  onProgress: (progress) => console.error(`[rag] ${progress.sourceId}: ${progress.chunks} chunks, ${progress.failures} failures`)
});
console.log(JSON.stringify(report, null, 2));
if (report.status !== 'succeeded') process.exitCode = 1;

