import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { getKnowledgeDatabase } from '../db/knowledge.js';
import { validateRagIndex } from '../knowledge/rag/validator.js';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(scriptDirectory, '..', '.env') });
const report = await validateRagIndex(getKnowledgeDatabase());
const reportArgument=process.argv.find((argument)=>argument.startsWith('--report='));
if(reportArgument) await fs.writeFile(path.resolve(reportArgument.slice(9)),JSON.stringify(report,null,2));
console.log(JSON.stringify(report, null, 2));
if (!report.ok) process.exitCode = 1;
