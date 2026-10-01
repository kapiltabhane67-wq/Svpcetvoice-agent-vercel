import { useVerifiedKnowledge } from '../../hooks/useVerifiedKnowledge.js';
import { programmeOptions } from '../../voice/programmePresentation.js';
import { knowledgeDisplay } from '../../voice/browserKnowledge.js';
export default function Programs() {
  const { loading, result } = useVerifiedKnowledge('What programmes are available?');
  const programmes = programmeOptions(result);
  return <section className="programs section" id="programs"><div className="section-heading"><p className="eyebrow"><span/> Courses for real momentum</p><h2>Choose a discipline.<br/>Make it <em>yours.</em></h2><p>Programme information from verified admissions records. Ask the assistant about routes, eligibility and fees.</p></div>
    {loading ? <p>Loading verified programmes…</p> : <p data-knowledge-status={result.status}>{knowledgeDisplay(result)}</p>}
    <div className="program-grid">{programmes.map((item, index) => <article className="program-card" key={item.id} data-assertion-id={item.assertionId}><div className="card-index">{index + 1}</div><div><h3>{item.label}</h3><p>Verified academic year: {item.academicYear}</p></div><dl><div><dt>Sanctioned intake</dt><dd>{item.intake}</dd></div><div><dt>Availability</dt><dd>Not current vacancy</dd></div></dl><span className="arrow">↗</span></article>)}</div></section>;
}
