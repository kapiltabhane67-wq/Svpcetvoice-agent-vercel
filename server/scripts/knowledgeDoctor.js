import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { knowledgeDatabaseHealth } from '../db/knowledge.js';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(scriptDirectory, '..', '.env') });

const result = await knowledgeDatabaseHealth();
console.log(JSON.stringify(result, null, 2));
if (!result.ready) process.exitCode = 1;
