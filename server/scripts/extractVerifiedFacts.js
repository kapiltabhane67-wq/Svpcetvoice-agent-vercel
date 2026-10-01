import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { getKnowledgeDatabase } from '../db/knowledge.js';
import { extractVerifiedFacts } from '../knowledge/facts/stage6Extractor.js';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(scriptDirectory, '..', '.env') });

const result = await extractVerifiedFacts(getKnowledgeDatabase());
console.log(JSON.stringify({
  runId: result.runId,
  eligibleSources: result.eligibleSourceCount,
  activeSources: result.activeSourceCount,
  counts: result.counts
}, null, 2));

