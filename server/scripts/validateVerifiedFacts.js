import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { getKnowledgeDatabase } from '../db/knowledge.js';
import { validateVerifiedFacts } from '../knowledge/facts/stage6Validator.js';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(scriptDirectory, '..', '.env') });

const report = await validateVerifiedFacts(getKnowledgeDatabase());
console.log(JSON.stringify(report, null, 2));
if (!report.ok) process.exitCode = 1;

