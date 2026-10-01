import { useEffect, useState } from 'react';
import { api } from '../../lib.js';
import { PageHeading } from './CallHistory.jsx';
export default function AgentPrompt() {
  const [prompt, setPrompt] = useState('Loading active instructions…');
  useEffect(() => { let active = true; api('/api/session/policy').then(result => { if (active) setPrompt(result.instructions); }).catch(() => { if (active) setPrompt('Active instructions are temporarily unavailable.'); }); return () => { active = false; }; }, []);
  return <div className="console-page"><PageHeading eyebrow="Agent" title="Prompt" description="Active browser behavior policy. Facts come only from the central knowledge service."/><section className="console-card prompt-card"><pre>{prompt}</pre></section></div>;
}
