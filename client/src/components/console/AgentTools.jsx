import { PageHeading } from './CallHistory.jsx';
const tools = [
  ['query_svpcet_knowledge', 'Look up verified college information (programmes, fees, eligibility, documents, dates, hostel, scholarships, Ph.D.) from the knowledge service before any factual answer.', 'question, resetContext, applicantQualification, replacePreviousAnswers'],
  ['capture_lead', 'Save an enquiry only after the visitor asks for, or agrees to, follow-up and has given their name, phone number and course interest.', 'name, phone, courseInterest'],
  ['schedule_callback', 'Record a callback request for the admissions team at the date and time the visitor prefers. This is a request, not a confirmed appointment.', 'date, time, reason'],
  ['begin_application', 'Start an application draft and share the secure document-upload link after the visitor explicitly asks to apply.', 'name, phone, email, courseInterest'],
  ['navigate_website', 'Open a public website section the visitor asks to see. Staff pages are never opened.', 'section']
];
export default function AgentTools() { return <div className="console-page"><PageHeading eyebrow="Agent" title="Tools" description="Functions available to Master Mrunmay during a live conversation."/><div className="tool-grid">{tools.map(([name, description, params]) => <article className="console-card tool-card" key={name}><span>ƒx Function</span><h2>{name}</h2><p>{description}</p><div><b>Parameters</b><code>{params}</code></div></article>)}</div></div>; }
