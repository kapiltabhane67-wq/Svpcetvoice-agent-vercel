// Conversation memory and evidence applicability are different things. Never
// clear the caller's profile just to search a college-wide topic.
export function scopeForQuestion(plan, normalization) {
  const memory = normalization.updatedContext;
  const explicit = normalization.resolved || {};
  let context = { ...memory };
  let kind = 'applicable_records';
  const limitations = [];
  if(['eligibility','admission_overview'].includes(plan.intent)) {
    kind='eligibility_reference';
    limitations.push('Published reference criteria, not a complete personal eligibility decision. An unlisted qualification is not automatically a final rejection.');
    if(!explicit.entranceExam)context.entranceExam=null;
  }
  if (['programme', 'branch'].includes(plan.intent)) {
    kind = 'course_catalogue';
    const allCollege = /\ball (?:college )?(?:courses|programmes|programs)\b/.test(plan.question) && !explicit.program;
    const allBranches = /\b(?:all|other)\b.{0,40}\b(?:branches|courses|programmes|programs)\b/.test(plan.question);
    context = { academicYear: memory.academicYear, program: allCollege ? null : memory.program,
      branch: allCollege || allBranches ? null : explicit.branch || null };
    limitations.push('Course names only. This catalogue does not confirm admission-route availability, eligibility, sanctioned seats or current vacancies.');
  } else if (plan.isolatedScope || ['placements', 'transport', 'facilities'].includes(plan.intent)) {
    kind = 'college_information';
    context = { academicYear: memory.academicYear };
    if (plan.intent === 'placements') {
      context.program = explicit.program || null;
      context.branch = explicit.branch || null;
    }
  } else if (['admission_process', 'scholarship'].includes(plan.intent)) {
    // These procedures are programme/route specific, not normally branch specific.
    context.branch = explicit.branch || null;
  }
  if (plan.intent === 'entrance_exam' && !explicit.entranceExam) context.entranceExam = null;
  return { context, kind, limitations,
    requestedAdmissionRoute: memory.admissionRoute || null };
}
