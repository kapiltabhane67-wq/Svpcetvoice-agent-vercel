import { useEffect, useState } from 'react';
import { apiUrl } from '../lib.js';
import { fetchBrowserKnowledge } from '../voice/browserKnowledge.js';
// Read-only presentation client. No fallback facts or persisted answer cache.
export function useVerifiedKnowledge(question) {
  const [state, setState] = useState({ loading: true, result: null });
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setState({ loading: true, result: null });
    fetchBrowserKnowledge(apiUrl('/api/knowledge/query'), question, {}, controller.signal)
      .then(result => { if (active) setState({ loading: false, result }); })
      .catch(() => { if (active) setState({ loading: false, result: { status: 'service_unavailable' } }); });
    return () => { active = false; controller.abort(); };
  }, [question]);
  return state;
}
