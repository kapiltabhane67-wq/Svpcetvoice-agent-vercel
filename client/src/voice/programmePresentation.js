// Presentation of facts selected by queryKnowledge(), not a programme database.
export function programmeOptions(result) {
  if (result?.status !== 'ok') return [];
  const options = new Map();
  for (const fact of result.facts || []) {
    if (fact.type !== 'sanctioned_intake' || !fact.programmeName || !fact.evidenceIds?.length) continue;
    const id = [fact.program, fact.branch, fact.admissionRoute].join(':');
    if (!options.has(id)) options.set(id, {
      id, label: [fact.programmeName, fact.branchName].filter(Boolean).join(' — '),
      intake: fact.value.sanctioned_intake, academicYear: fact.academicYear,
      assertionId: fact.assertionId
    });
  }
  return [...options.values()];
}
