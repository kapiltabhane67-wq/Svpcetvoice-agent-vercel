import { databaseBranch } from './policy.js';

// Raw public evidence only, never generated replies or applicant data. A fresh
// database revision must be read on EVERY request before consulting this cache.
export function createRevisionCache({maxEntries=64,maxBytes=8_000_000,ttlMs=120000,now=Date.now}={}) {
  const entries=new Map();let bytes=0;
  const remove=key=>{const old=entries.get(key);if(old)bytes-=old.bytes;entries.delete(key);};
  return {
    get(key) {
      const entry=entries.get(key);
      if(!entry)return undefined;
      if(entry.expires<=now()){remove(key);return undefined;}
      entries.delete(key);entries.set(key,entry);
      return structuredClone(entry.value);
    },
    set(key,value) {
      const size=Buffer.byteLength(JSON.stringify(value));
      if(size>maxBytes)return;
      remove(key);
      while(entries.size&&(entries.size>=maxEntries||bytes+size>maxBytes))remove(entries.keys().next().value);
      entries.set(key,{value:structuredClone(value),bytes:size,expires:now()+ttlMs});bytes+=size;
    },
    clear(){entries.clear();bytes=0;}
  };
}

export const publicEvidenceCache=createRevisionCache();

export function revisionCachedRepository(repository,{cache,namespace,snapshot}) {
  const stats={hits:0,misses:0};
  // The revision includes DB CURRENT_DATE so effective-date changes invalidate
  // evidence even when no table was edited overnight.
  const keyFor=(method,args)=>JSON.stringify([namespace,snapshot.generation,method,args]);
  async function read(method,args,keyArgs=args) {
    const key=keyFor(method,keyArgs),cached=cache.get(key);
    if(cached!==undefined){stats.hits++;return cached;}
    stats.misses++;
    const value=await repository[method](...args);
    cache.set(key,value);return value;
  }
  return {...repository,cacheStats:stats,
    facts(plan,context){
      const scope=plan.isolatedScope?{}:context;
      return read('facts',[plan,context],[plan.types,scope.program||null,databaseBranch(scope),scope.admissionRoute||null,context.academicYear]);
    },
    conflicts:(...args)=>read('conflicts',args),
    conflictEvidence:(...args)=>read('conflictEvidence',args)
  };
}
