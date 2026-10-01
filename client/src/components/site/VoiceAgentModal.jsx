import { useEffect, useRef } from 'react';
import { useRealtimeAgent } from '../../hooks/useRealtimeAgent.js';

const readable = {
  idle: 'Ready to connect.',
  connecting: 'Connecting…',
  connected: 'Connected. Speak whenever you are ready.',
  disconnected: 'The conversation has ended.'
};

const starters = [
  '“Which B.Tech branches are offered?”',
  '“What is the fee for MBA?”',
  '“Am I eligible for Direct Second Year?”'
];

export default function VoiceAgentModal({ open, onClose }) {
  const { status, transcript, lead, error, voiceState, connect, stop } = useRealtimeAgent();
  const transcriptEnd = useRef(null);
  const capturedCount = [lead.name, lead.phone, lead.courseInterest].filter(Boolean).length;
  const stateCopy = voiceState === 'listening'
    ? 'Listening…'
    : voiceState === 'speaking'
      ? 'Master Mrunmay is answering.'
      : status === 'connecting'
        ? 'Setting up your conversation…'
        : 'Ask about programmes, fees, eligibility, scholarships or hostel.';

  useEffect(() => { if (open) connect(); }, [open]);
  useEffect(() => {
    const target = transcriptEnd.current;
    if (typeof target?.scrollIntoView === 'function') target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [transcript]);

  if (!open) return null;
  const close = async () => { await stop(status === 'disconnected' ? 'failed' : 'completed'); onClose(); };

  return <div className="voice-backdrop mrunmay-backdrop" role="presentation"><section className="voice-modal mrunmay-modal" role="dialog" aria-modal="true" aria-labelledby="voice-title"><header className="voice-header mrunmay-header"><div><p className="modal-kicker">St. Vincent Pallotti College of Engineering and Technology, Nagpur</p><h2 id="voice-title">Admissions Assistant <span>✦</span></h2></div><div className="mrunmay-header-actions"><span className="mrunmay-live"><i/> AI assistant</span><button className="icon-button" aria-label="Close voice assistant" onClick={close}>×</button></div></header><div className="voice-main mrunmay-main"><section className="voice-stage mrunmay-stage"><div className={`mrunmay-orbit ${voiceState} ${status}`} aria-label={`Master Mrunmay is ${voiceState}`}><i/><i/><i/><div className="mrunmay-core"><span>MM</span><b>{voiceState === 'listening' ? 'Listening' : voiceState === 'speaking' ? 'Speaking' : status === 'connecting' ? 'Connecting' : 'Mrunmay'}</b><small>admissions assistant</small></div></div><p className="mrunmay-energy">{stateCopy}</p><div className={`connection-pill ${status}`}><i/>{readable[status]}</div>{error && <div className="voice-error"><b>Unable to continue</b><span>{error}</span>{status === 'disconnected' && <button onClick={() => connect()}>Try again</button>}</div>}{!error && <div className="mrunmay-vibe"><span>verified answers</span><span>English · हिंदी</span><span>2026-27 information</span></div>}<button className="end-call mrunmay-end" onClick={close}>End conversation <span>×</span></button></section><section className="conversation-pane mrunmay-conversation"><div className="pane-heading"><div><span>Conversation</span><small>{status === 'connected' ? 'Live transcript' : 'Preparing microphone'}</small></div><b>{transcript.length ? `${transcript.length} messages` : 'New'}</b></div><div className="transcript mrunmay-transcript">{!transcript.length && <div className="transcript-empty mrunmay-empty"><span>✦</span><h3>{status === 'connecting' ? 'Connecting to Master Mrunmay…' : 'How can we help you today?'}</h3><p>{status === 'connecting' ? 'Please allow microphone access when your browser asks.' : 'Answers come from verified SVPCET admissions information. You can speak in English or Hindi.'}</p><div className="mrunmay-starters">{starters.map((starter) => <span key={starter}>{starter}</span>)}</div></div>}{transcript.map((line) => <div className={`transcript-line ${line.speaker}`} key={line.key}><span>{line.speaker === 'you' ? 'You' : 'Master Mrunmay'}</span><p>{line.text}</p></div>)}<div ref={transcriptEnd}/></div></section><aside className="capture-pane mrunmay-capture"><div className="pane-heading"><div><span>Your enquiry details</span><small>Only what you choose to share</small></div><b>{capturedCount}/3</b></div><div className="mrunmay-progress" aria-label={`${capturedCount} of 3 enquiry details shared`}><i style={{ width: `${(capturedCount / 3) * 100}%` }}/></div><p className="mrunmay-progress-copy">{capturedCount === 3 ? 'Thank you. The admissions team can follow up on your enquiry.' : 'Details appear here only if you request a callback or an application.'}</p><div className="capture-fields"><Field label="Name" value={lead.name} icon="✦"/><Field label="Phone" value={lead.phone} icon="⌁"/><Field label="Course interest" value={lead.courseInterest} icon="↗"/><Field label="Callback" value={lead.callback ? `${lead.callback.date} · ${lead.callback.time}` : ''} icon="◷"/></div><div className="privacy-note mrunmay-privacy"><span>◇</span> Details you share are used only by the SVPCET admissions team to respond to your enquiry.</div></aside></div></section></div>;
}

function Field({ label, value, icon }) {
  return <div className={value ? 'captured-field complete' : 'captured-field'}><i>{icon}</i><div><span>{label}</span><b>{value || 'Not provided'}</b></div></div>;
}
