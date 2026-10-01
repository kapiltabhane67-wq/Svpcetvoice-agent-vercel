import { useVerifiedKnowledge } from '../../hooks/useVerifiedKnowledge.js';
import { knowledgeDisplay } from '../../voice/browserKnowledge.js';
import {apiUrl} from '../../lib.js';
export default function VerifiedKnowledge({ question }) {
  const { loading, result } = useVerifiedKnowledge(question);
  return <div aria-live="polite" data-knowledge-status={result?.status || 'loading'}>
    {loading ? <p>Loading verified information…</p> : <><small>Knowledge status: {result.status}</small><p style={{whiteSpace:'pre-wrap'}}>{knowledgeDisplay(result)}</p>{result.evidence?.length>0&&<ul>{[...new Map(result.evidence.map(e=>[e.sourceUrl+':'+e.page,e])).values()].filter(e=>e.sourceUrl).map(e=><li key={e.sourceUrl+':'+e.page}><a href={apiUrl(e.sourceUrl)} target="_blank" rel="noreferrer">{e.sourceTitle||'Source'}{e.page?' · page '+e.page:''}</a></li>)}</ul>}</>}
  </div>;
}
