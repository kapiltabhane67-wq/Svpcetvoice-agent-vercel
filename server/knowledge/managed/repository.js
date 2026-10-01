import {ensurePostgres,getDatabase} from '../../routes/store.js';
export function createDocumentRepository({postgres=Boolean(process.env.DATABASE_URL)}={}) {
 let ready;
 async function raw(sql,args=[]) {
  if(postgres){let i=0;return (await ensurePostgres()).query(sql.replace(/\?/g,()=>'$'+(++i)),args);}
  const db=await getDatabase(),statement=db.prepare(sql);
  if(/^SELECT|RETURNING/i.test(sql)||/\bRETURNING\b/i.test(sql))return statement.all(...args);
  statement.run(...args);return [];
 }
 async function init(){if(!ready)ready=raw('CREATE TABLE IF NOT EXISTS college_knowledge_documents (id TEXT PRIMARY KEY, revision INTEGER NOT NULL, record TEXT NOT NULL)').catch(e=>{ready=null;throw e});await ready;}
 return {
  async list(){await init();return (await raw('SELECT record,revision FROM college_knowledge_documents ORDER BY id')).map(r=>({...JSON.parse(r.record),revision:r.revision}));},
  async get(id){await init();const [r]=await raw('SELECT record,revision FROM college_knowledge_documents WHERE id=?',[id]);return r?{...JSON.parse(r.record),revision:r.revision}:null;},
  async save(record,expectedRevision=null){await init();const data=JSON.stringify(record);
   const rows=expectedRevision===null?await raw('INSERT INTO college_knowledge_documents(id,revision,record) VALUES(?,1,?) ON CONFLICT(id) DO NOTHING RETURNING revision',[record.id,data]):
    await raw('UPDATE college_knowledge_documents SET record=?,revision=revision+1 WHERE id=? AND revision=? RETURNING revision',[data,record.id,expectedRevision]);
   if(!rows.length)throw Object.assign(new Error('This document changed. Reload before saving.'),{status:409});
   return {...record,revision:rows[0].revision};
  }
 };
}
export const documentRepository=createDocumentRepository();

