import dotenv from 'dotenv';
import fs from 'node:fs/promises';
import {createKnowledgeService} from '../knowledge/service/queryKnowledge.js';
dotenv.config({path:'server/.env'});
const baseline=process.argv.includes('--baseline');
const service=createKnowledgeService(baseline?{cache:null}:{});
const report={mode:baseline?'cache-disabled baseline':'revision-validated public evidence cache',turns:[]};
for(const question of ['MCA open category published full fee','MCA open category published full fee',
  'What is the published full fee for MCA open category?','BTech CSE sanctioned intake','BTech CSE sanctioned intake']){
  const r=await service({question});
  const row={question,status:r.status,latencyMs:r.latencyMs,timings:r.timings,answer:r.canonicalAnswer};
  report.turns.push(row);console.log(JSON.stringify(row));
}
report.pass=report.turns.every(t=>t.status==='ok');
await fs.writeFile(`docs/knowledge-latency-${baseline?'baseline':'after'}.json`,JSON.stringify(report,null,2));
if(!report.pass)process.exitCode=1;
