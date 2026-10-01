import { ensurePostgres, getDatabase } from '../routes/store.js';
import { authSchema } from './schema.js';

export function createAuthStore({ postgres = Boolean(process.env.DATABASE_URL) } = {}) {
  let ready;
  async function raw(sql, args = []) {
    if (postgres) {
      let i=0;
      return (await ensurePostgres()).query(sql.replace(/\?/g,()=>`$${++i}`),args);
    }
    const db = await getDatabase();
    db.exec('PRAGMA foreign_keys = ON');
    const statement = db.prepare(sql);
    if (/^\s*SELECT\b|\bRETURNING\b/i.test(sql)) return statement.all(...args);
    statement.run(...args); return [];
  }
  async function migrate() {
    if (!ready) ready = (async()=>{for(const sql of authSchema)await raw(sql);})().catch(e=>{ready=null;throw e;});
    return ready;
  }
  async function query(sql,args=[]) { await migrate(); return raw(sql,args); }
  return {query,migrate};
}
export const authStore = createAuthStore();
