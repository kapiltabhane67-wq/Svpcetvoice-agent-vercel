import { tokenize, tokensMatchAt } from './text.js';

const INTENT_RULES = Object.freeze([
  { intent: 'eligibility', priority: 100, phrases: ['eligibility', 'eligible', 'qualification', 'criteria', 'yogyata', 'patrata', 'apply kar sakta', 'apply kar sakti', 'can i apply', 'can i get', 'can i join', 'can i take admission', 'am i eligible', 'minimum marks', 'minimum percentage', 'required subjects'] },
  { intent: 'programme_code', priority: 115, phrases: ['code', 'codes', 'dte code', 'option code', 'institute code'] },
  { intent: 'duration', priority: 100, phrases: ['programme duration', 'course duration', 'how many years'] },
  { intent: 'cutoff', priority: 115, phrases: ['cutoff', 'cut off', 'cut offs', 'cutoffs'] },
  { intent: 'fee', priority: 100, phrases: ['fee', 'fees', 'cost', 'charges', 'fee structure', 'instalment', 'instalments', 'installment', 'installments'] },
  { intent: 'documents', priority: 100, phrases: ['document', 'documents', 'documentation', 'dastavez', 'dastavej', 'kagaz', 'kaagaz', 'certificate', 'certificates', 'papers', 'checklist'] },
  { intent: 'intake', priority: 100, phrases: ['intake', 'sanctioned intake', 'seat intake', 'how many seats', 'seats'] },
  { intent: 'entrance_exam', priority: 100, phrases: ['entrance exam', 'entrance examination', 'exam required', 'which exam', 'cet exam'] },
  { intent: 'deadline', priority: 110, phrases: ['deadline', 'last date', 'closing date'] },
  { intent: 'date', priority: 100, phrases: ['admission date', 'schedule', 'timeline', 'when admission', 'dates'] },
  { intent: 'scholarship', priority: 100, phrases: ['scholarship', 'scholarships', 'freeship', 'fee concession'] },
  { intent: 'hostel', priority: 100, phrases: ['hostel', 'accommodation', 'hostel room'] },
  { intent: 'pet', priority: 105, phrases: ['pet', 'phd entrance test', 'pet exam'] },
  { intent: 'contact', priority: 100, phrases: ['contact', 'phone number', 'email', 'address', 'admission office'] },
  { intent: 'application', priority: 100, phrases: ['application', 'apply now', 'application form', 'enquiry form', 'inquiry form'] },
  { intent: 'callback', priority: 100, phrases: ['callback', 'call back', 'call me', 'appointment', 'counsellor call', 'counselor call'] },
  { intent: 'placements', priority: 90, phrases: ['placement', 'placements', 'recruiters', 'internships', 'salary package'] },
  { intent: 'transport', priority: 90, phrases: ['transport', 'bus', 'buses', 'bus routes'] },
  { intent: 'facilities', priority: 85, phrases: ['facilities', 'campus', 'library', 'laboratories', 'sports'] },
  { intent: 'college_overview', priority: 95, phrases: ['tell me about your college', 'tell me about the college', 'give me details about your college', 'give me detail about your college', 'college details', 'college information', 'college overview', 'about your college', 'about the college', 'what is your college', 'how is your college', 'describe the college'] },
  { intent: 'admission_process', priority: 80, phrases: ['admission process', 'procedure', 'how to apply', 'admission procedure'] },
  // "Admission" alone supplies context; it must not swallow "which courses".
  { intent: 'admission_process', priority: 55, phrases: ['admission', 'admissions'] },
  { intent: 'branch', priority: 70, phrases: ['branch', 'branches', 'specialization', 'specializations'] },
  { intent: 'programme', priority: 60, phrases: ['course', 'courses', 'program', 'programs', 'programme', 'programmes', 'what is available'] },
  { intent: 'phd', priority: 50, phrases: ['phd', 'doctoral', 'research centre', 'research center', 'progress seminar', 'coursework', 'course work', 'research regulations'] }
]);

const COMPILED_RULES = INTENT_RULES.map((rule) => ({
  ...rule,
  phrases: rule.phrases.map((phrase) => tokenize(phrase))
}));

function phrasePosition(tokens, phraseTokens) {
  for (let start = 0; start <= tokens.length - phraseTokens.length; start += 1) {
    if (tokensMatchAt(tokens, phraseTokens, start)) return start;
  }
  return -1;
}

export function resolveIntent(tokens, resolvedEntities = {}) {
  const candidates = [];
  for (const rule of COMPILED_RULES) {
    for (const phraseTokens of rule.phrases) {
      const position = phrasePosition(tokens, phraseTokens);
      if (position < 0) continue;
      candidates.push({
        intent: rule.intent,
        priority: rule.priority,
        phraseLength: phraseTokens.length,
        position
      });
    }
  }

  if (!candidates.length && resolvedEntities.entranceExam) return 'entrance_exam';
  if (!candidates.length && resolvedEntities.program === 'phd') return 'phd';
  if (!candidates.length) return null;

  candidates.sort((left, right) => (
    right.priority - left.priority
    || right.phraseLength - left.phraseLength
    || left.position - right.position
    || left.intent.localeCompare(right.intent)
  ));
  return candidates[0].intent;
}
