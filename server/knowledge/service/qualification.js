import { QUALIFICATIONS } from '../normalization/educationRoles.js';
import { normalizeText } from '../normalization/text.js';

export function qualificationAssessment(facts,context) {
  const qualification=QUALIFICATIONS.find(q=>q.canonical===context.qualification);
  if(!qualification)return null;
  const rows=facts.filter(f=>f.fact_type==='eligibility_rule'&&typeof f.typed_value?.text_value==='string'
    && /qualification|route|degree/i.test(f.field_key));
  const labels=[...new Set(rows.map(f=>f.typed_value.text_value))];
  const mentioned=labels.some(label=>qualification.aliases.some(alias=>
    (` ${normalizeText(label)} `).includes(` ${normalizeText(alias)} `)));
  const name=qualification.canonical==='diploma'?'diploma':qualification.canonical.toUpperCase();
  return {qualification:qualification.canonical,decision:'not_determined',referenceQualifications:labels,
    generatedFromAssertionIds:rows.map(f=>f.fact_id),
    text:labels.length?`The retrieved criteria name these qualification routes: ${labels.join('; ')}. `+
      (mentioned?`Your ${name} background is mentioned, but that alone does not establish personal eligibility; the remaining conditions must also be checked.`:
      `They do not explicitly confirm ${name} as a qualifying route. Admission on ${name} alone is therefore not confirmed by these records; this is not a final ineligibility decision.`):
      `The retrieved criteria do not settle whether your ${name} qualification meets every requirement. I cannot confirm personal eligibility from these records alone.`};
}
