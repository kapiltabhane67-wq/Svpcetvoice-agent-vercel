// Process-local developer diagnostics only. Never persist/log raw inputs or source text.
export function createKnowledgeTraceStore({ ttlMs=15*60*1000, maxEntries=500, now=Date.now }={}) {
  ttlMs=Math.max(1000,Math.min(3600000,Number(ttlMs)||900000));
  maxEntries=Math.max(1,Math.min(2000,Number(maxEntries)||500));
  const entries=[];
  const prune=()=>{while(entries.length && (entries[0].expiresAt<=now() || entries.length>maxEntries))entries.shift();};
  const timer=setInterval(prune,Math.min(ttlMs,60000));timer.unref?.();
  return {
    record(trace) {
      const {requestId,intent,entities,route,assertionIds,chunkIds,status,latencyMs,generation}=trace;
      entries.push({requestId,intent,entities,route,assertionIds,chunkIds,status,latencyMs,generation,
        recordedAt:new Date(now()).toISOString(),expiresAt:now()+ttlMs});prune();
    },
    snapshot(){prune();return structuredClone(entries);},
    close(){clearInterval(timer);entries.splice(0);},
    retention:{ttlMs,maxEntries,storage:'process_memory',publicEndpoint:false}
  };
}
export const knowledgeTraces=createKnowledgeTraceStore({
  ttlMs:process.env.KNOWLEDGE_TRACE_TTL_MS,maxEntries:process.env.KNOWLEDGE_TRACE_MAX_ENTRIES
});
