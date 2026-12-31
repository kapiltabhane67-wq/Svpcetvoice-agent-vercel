import fs from 'node:fs/promises';
import dotenv from 'dotenv';
import {getKnowledgeDatabase} from '../db/knowledge.js';
import {consolidateProvidedSources} from '../knowledge/rag/consolidateProvidedSources.js';
dotenv.config({path:'server/.env',quiet:true});
const report=await consolidateProvidedSources(getKnowledgeDatabase(),{dryRun:process.argv.includes('--dry-run')});
await fs.mkdir('artifacts',{recursive:true});
await fs.writeFile(`artifacts/source-consolidation-${report.dryRun?'plan':'result'}.json`,JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));
