import crypto from 'node:crypto';
import {providedSourceSpecs} from './providedSourceSpecs.js';
import {
  institution, programmes, btechBranches, mtechBranches, phdBranches, routes,
  programmeRoutes, categories, exams, feeRows, hostelFacts, phdVacancies,
  deferredCandidates
} from './stage6Catalog.js';

const PIPELINE_VERSION = 'stage6-verified-facts-v1';
const ACTIVE_YEAR = '2026-27';
const HUB = 'svpcet-admissions-hub';
const AICTE_EOA = 'svpcet-aicte-eoa-report-2026-27';
const AICTE_INTAKE_ANCHORS = Object.freeze({
  btech_computer_science_engineering: { anchor: '120 120', pageNumber: 2 },
  btech_mechanical_engineering: { anchor: 'MECHANICAL', pageNumber: 2 },
  btech_electrical_engineering: { anchor: 'ELECTRICAL', pageNumber: 2 },
  btech_electronics_telecommunication: { anchor: 'TELECOMMUNIC', pageNumber: 2 },
  btech_information_technology: { anchor: 'INFORMATION', pageNumber: 2 },
  btech_civil_engineering: { anchor: 'CIVIL', pageNumber: 2 },
  btech_data_science: { anchor: 'DATA', pageNumber: 1 },
  btech_artificial_intelligence: { anchor: 'ARTIFICIAL', pageNumber: 1 },
  btech_computer_science_business_systems: { anchor: 'BUSINESS', pageNumber: 2 },
  btech_cyber_security: { anchor: 'CYBER', pageNumber: 2 },
  btech_industrial_iot: { anchor: 'INDUSTRIAL', pageNumber: 2 },
  btech_robotics_artificial_intelligence: { anchor: 'ROBOTICS', pageNumber: 2 },
  mtech_big_data_analytics: { anchor: 'BIG DATA', pageNumber: 3 },
  mtech_automotive_technology: { anchor: 'AUTOMOTIVE', pageNumber: 3 },
  mtech_power_electronics_power_systems: { anchor: 'POWER', pageNumber: 3 },
  mtech_embedded_system_vlsi: { anchor: 'EMBEDDED', pageNumber: 3 },
  mtech_structural_engineering: { anchor: 'STRUCTURAL', pageNumber: 3 },
  mtech_computer_science_ai_ml: { anchor: 'MACHINE LEARNING', pageNumber: 3 }
});

const hash = (value) => crypto.createHash('sha256').update(
  typeof value === 'string' ? value : JSON.stringify(value, Object.keys(value).sort())
).digest('hex');
const slug = (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const rows = (result) => Array.isArray(result) ? result : (result?.rows || []);
const compact = (value) => String(value || '').replace(/\s+/g, ' ').trim();

function excerptAround(text, anchor, radius = 260) {
  const cleanText = compact(text);
  const cleanAnchor = compact(anchor);
  const index = cleanText.toLowerCase().indexOf(cleanAnchor.toLowerCase());
  if (index < 0) return null;
  return cleanText.slice(Math.max(0, index - radius), Math.min(cleanText.length, index + cleanAnchor.length + radius));
}

function factIdentity(spec) {
  const dimensions = {
    factType: spec.factType,
    topicKey: spec.topicKey,
    fieldKey: spec.fieldKey,
    academicYear: spec.academicYear || ACTIVE_YEAR,
    institutionId: institution.institutionId,
    programmeId: spec.programmeId || null,
    branchId: spec.branchId || null,
    routeId: spec.routeId || null,
    categoryId: spec.categoryId || null,
    genderScope: spec.genderScope || 'all',
    domicileScope: spec.domicileScope || 'all',
    minorityScope: spec.minorityScope || 'all',
    accessClass: 'public'
  };
  const scopeFingerprint = hash(JSON.stringify(dimensions));
  const valueFingerprint = hash(JSON.stringify(spec.typed));
  return {
    dimensions,
    scopeFingerprint,
    valueFingerprint,
    scopeId: `s6_scope_${scopeFingerprint.slice(0, 24)}`,
    factId: `s6_fact_${hash(`${scopeFingerprint}:${valueFingerprint}`).slice(0, 24)}`
  };
}

async function loadEvidenceCorpus(database) {
  const result = await database.query(`
    SELECT ep.extracted_page_id, ep.extracted_document_id, ep.source_id, ep.version_id,
           ep.page_number, ep.normalized_text, ep.access_class, s.classification,
           s.authority_group, ed.document_title
    FROM knowledge.extracted_pages ep
    JOIN knowledge.extracted_documents ed ON ed.extracted_document_id = ep.extracted_document_id
    JOIN knowledge.sources s ON s.source_id = ep.source_id
    WHERE ed.is_active
      AND ed.extraction_status = 'succeeded'
      AND ep.extraction_status <> 'unreadable'
      AND s.access_class = 'public'
    ORDER BY ep.source_id, ep.page_number
  `);
  const bySource = new Map();
  for (const page of rows(result)) {
    if (!bySource.has(page.source_id)) bySource.set(page.source_id, []);
    bySource.get(page.source_id).push(page);
  }
  return bySource;
}

function findEvidence(corpus, requirement) {
  const pages = corpus.get(requirement.sourceId) || [];
  const anchors = Array.isArray(requirement.anchor) ? requirement.anchor : [requirement.anchor];
  for (const page of pages) {
    if (requirement.pageNumber && page.page_number !== requirement.pageNumber) continue;
    for (const anchor of anchors) {
      const cleanText = compact(page.normalized_text);
      const afterIndex = requirement.after
        ? cleanText.toLowerCase().indexOf(compact(requirement.after).toLowerCase()) : 0;
      if (afterIndex < 0) continue;
      const scopedText = cleanText.slice(afterIndex);
      const scopedAnchorIndex = scopedText.toLowerCase().indexOf(compact(anchor).toLowerCase());
      if (scopedAnchorIndex < 0) continue;
      const absoluteIndex = afterIndex + scopedAnchorIndex;
      const radius = requirement.radius || 300;
      const excerpt = cleanText.slice(Math.max(0, absoluteIndex - radius),
        Math.min(cleanText.length, absoluteIndex + compact(anchor).length + radius));
      const requiredTokens = (requirement.requiredTokens || []).map(compact);
      if (!requiredTokens.every((token) => excerpt.toLowerCase().includes(token.toLowerCase()))) continue;
      return { ...page, excerpt, anchor: compact(anchor) };
    }
  }
  return null;
}

function sectionMarker(programmeId, routeId) {
  if (programmeId === 'btech' && routeId === 'first_year') return 'Fee Structures (for Admission in 2026)';
  if (programmeId === 'btech' && routeId === 'direct_second_year') return 'AVAILABLE SEATS FOR DIRECT SECOND YEAR ADMISSIONS';
  if (programmeId === 'mtech') return '| COURSE NAME | BRANCH CODE | SANCTIONED INTAKE |';
  if (programmeId === 'bba') return 'Eligibility Criteria for BBA';
  if (programmeId === 'bca') return 'Eligibility Criteria for BCA';
  if (programmeId === 'mba') return 'Eligibility Criteria for MBA';
  if (programmeId === 'mca') return 'Eligibility Criteria for MCA';
  return null;
}

function feeSectionMarker(feeKey) {
  if (feeKey === 'btech') return 'Fee Structures (for Admission in 2026)';
  if (feeKey === 'dsy') return 'AVAILABLE SEATS FOR DIRECT SECOND YEAR ADMISSIONS';
  if (feeKey === 'mtech') return '| COURSE NAME | BRANCH CODE | SANCTIONED INTAKE |';
  if (feeKey === 'bba') return '| BBA | DTE Code | Intake |';
  if (feeKey === 'bca') return '| BCA | DTE Code | Intake |';
  if (feeKey === 'mba') return '| MBA | DTE Code | Intake |';
  if (feeKey === 'mca') return '| MCA | DTE Code | Intake |';
  return null;
}

async function seedDimensions(database) {
  await database.query(`
    INSERT INTO knowledge.institutions (institution_id, official_name, short_name)
    VALUES ($1, $2, $3)
    ON CONFLICT (institution_id) DO UPDATE
      SET official_name = EXCLUDED.official_name, short_name = EXCLUDED.short_name, updated_at = NOW()
  `, [institution.institutionId, institution.officialName, institution.shortName]);

  for (const programme of programmes) {
    await database.query(`
      INSERT INTO knowledge.programmes
        (programme_id, institution_id, canonical_name, award_level, programme_family)
      VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (programme_id) DO UPDATE SET canonical_name = EXCLUDED.canonical_name,
        award_level = EXCLUDED.award_level, programme_family = EXCLUDED.programme_family, updated_at = NOW()
    `, [programme.programmeId, institution.institutionId, programme.canonicalName,
      programme.awardLevel, programme.programmeFamily]);
  }
  for (const branch of [...btechBranches, ...mtechBranches, ...phdBranches]) {
    await database.query(`
      INSERT INTO knowledge.branches (branch_id, programme_id, canonical_name, branch_kind)
      VALUES ($1,$2,$3,$4)
      ON CONFLICT (branch_id) DO UPDATE SET canonical_name = EXCLUDED.canonical_name,
        branch_kind = EXCLUDED.branch_kind, updated_at = NOW()
    `, [branch.branchId, branch.programmeId, branch.canonicalName,
      branch.programmeId === 'phd' ? 'research_centre' : 'branch']);
  }
  for (const route of routes) {
    await database.query(`
      INSERT INTO knowledge.admission_routes (route_id, canonical_name, route_kind)
      VALUES ($1,$2,$3)
      ON CONFLICT (route_id) DO UPDATE SET canonical_name = EXCLUDED.canonical_name,
        route_kind = EXCLUDED.route_kind, updated_at = NOW()
    `, [route.routeId, route.canonicalName, route.routeKind]);
  }
  for (const item of programmeRoutes) {
    await database.query(`
      INSERT INTO knowledge.programme_routes (programme_id, route_id) VALUES ($1,$2)
      ON CONFLICT (programme_id, route_id) DO UPDATE SET lifecycle_status = 'current'
    `, [item.programmeId, item.routeId]);
  }
  for (const category of categories) {
    await database.query(`
      INSERT INTO knowledge.applicant_categories (category_id, canonical_name, category_kind)
      VALUES ($1,$2,'fee')
      ON CONFLICT (category_id) DO UPDATE SET canonical_name = EXCLUDED.canonical_name
    `, [category.categoryId, category.canonicalName]);
  }
  for (const exam of exams) {
    await database.query(`
      INSERT INTO knowledge.entrance_exams (exam_id, canonical_name, conducting_authority)
      VALUES ($1,$2,$3)
      ON CONFLICT (exam_id) DO UPDATE SET canonical_name = EXCLUDED.canonical_name,
        conducting_authority = EXCLUDED.conducting_authority
    `, [exam.examId, exam.canonicalName, exam.conductingAuthority]);
  }
  for (const branch of phdBranches) {
    await database.query(`
      INSERT INTO knowledge.research_centres
        (research_centre_id, institution_id, programme_id, branch_id, centre_name)
      VALUES ($1,$2,'phd',$3,$4)
      ON CONFLICT (research_centre_id) DO UPDATE SET centre_name = EXCLUDED.centre_name
    `, [`centre_${branch.branchId}`, institution.institutionId, branch.branchId, branch.canonicalName]);
  }
  for (const [hostelId, hostelName, residentScope] of hostelFacts.capacities) {
    await database.query(`
      INSERT INTO knowledge.hostel_facilities (hostel_id, institution_id, hostel_name, resident_scope)
      VALUES ($1,$2,$3,$4)
      ON CONFLICT (hostel_id) DO UPDATE SET hostel_name = EXCLUDED.hostel_name,
        resident_scope = EXCLUDED.resident_scope
    `, [hostelId, institution.institutionId, hostelName, residentScope]);
  }
}

const branchFactSpecs = () => [...btechBranches, ...mtechBranches].flatMap((branch) => {
  const routeId = branch.programmeId === 'btech' ? 'first_year' : 'postgraduate';
  const sourceAnchor = `${branch.code} | ${branch.intake}`;
  return [
    {
      factType: 'sanctioned_intake', topicKey: 'intake', fieldKey: 'sanctioned_intake',
      programmeId: branch.programmeId, branchId: branch.branchId, routeId,
      typed: { sanctionedIntake: branch.intake, approvingAuthority: 'AICTE', approvalReference: 'EOA 2026-27' },
      evidence: [
        { sourceId: AICTE_EOA, ...AICTE_INTAKE_ANCHORS[branch.branchId], requiredTokens: [String(branch.intake)], radius: 500 },
        { sourceId: HUB, anchor: sourceAnchor, requiredTokens: [branch.code, String(branch.intake)] }
      ]
    },
    {
      factType: 'programme_code', topicKey: 'codes', fieldKey: 'dte_programme_code',
      programmeId: branch.programmeId, branchId: branch.branchId, routeId,
      typed: { codeType: 'dte_programme', codeValue: branch.code, issuingAuthority: 'DTE Maharashtra', codeStatus: 'current' },
      evidence: [{ sourceId: HUB, anchor: sourceAnchor, requiredTokens: [branch.code] }]
    }
  ];
});

const standaloneProgrammeSpecs = () => [
  ['bba', 'first_year', 'BBA', '0417410110', 120],
  ['bca', 'first_year', 'BCA', '0417410110', 120],
  ['mba', 'postgraduate', 'MBA', '0417410110', 60],
  ['mca', 'postgraduate', 'MCA', '0417424210', 60]
].flatMap(([programmeId, routeId, label, code, intake]) => {
  const anchor = `| ${label} | ${code} | ${intake} |`;
  const conflict = programmeId === 'bba' || programmeId === 'bca' ? 'confirmed' : 'none';
  return [
    {
      factType: 'sanctioned_intake', topicKey: 'intake', fieldKey: 'sanctioned_intake',
      programmeId, routeId, typed: { sanctionedIntake: intake, approvingAuthority: 'AICTE', approvalReference: 'EOA 2026-27' },
      evidence: [{ sourceId: AICTE_EOA,
        anchor: programmeId === 'bba' || programmeId === 'bca'
          ? `${label} Maharaj Nagpur University, ${intake}` : `${label} ${intake} ${intake}`,
        pageNumber: programmeId === 'bca' ? 4 : 3, radius: 500 },
        { sourceId: HUB, anchor }]
    },
    {
      factType: 'programme_code', topicKey: 'codes', fieldKey: 'displayed_dte_code',
      programmeId, routeId, conflictStatus: conflict,
      typed: { codeType: 'dte_programme', codeValue: code, issuingAuthority: 'DTE Maharashtra', codeStatus: 'current' },
      evidence: [{ sourceId: HUB, anchor }]
    }
  ];
});

const eligibilitySpecs = () => [
  ['btech', 'first_year', 'minimum_percentage_open', null, 'all', 45, 'Passed HSC or its equivalent examination with Physics and Mathematics as compulsory subjects'],
  ['btech', 'first_year', 'minimum_percentage_reserved', 'obc_ebc', 'all', 40, 'at least 40 % marks, in case of Backward Class categories'],
  ['btech', 'direct_second_year', 'minimum_percentage_diploma_open', null, 'all', 45, 'Passed Diploma Course in Engineering and Technology with at least 45% marks'],
  ['btech', 'direct_second_year', 'minimum_percentage_diploma_reserved', 'obc_ebc', 'all', 40, '40% marks in case of candidates of Backward Class categories'],
  ['mtech', 'postgraduate', 'minimum_percentage_open', null, 'all', 50, 'with at least 50% marks'],
  ['mtech', 'postgraduate', 'minimum_percentage_reserved', 'obc_ebc', 'all', 45, 'at least 45% marks in case of candidates of Backward Class categories'],
  ['mba', 'postgraduate', 'minimum_percentage_open', null, 'all', 50, 'at least fifty per cent marks in aggregate'],
  ['mba', 'postgraduate', 'minimum_percentage_reserved', 'obc_ebc', 'all', 45, 'at least forty five per cent in case of candidates of Reserved categories'],
  ['mca', 'postgraduate', 'minimum_percentage_open', null, 'all', 50, 'obtained at least fifty per cent marks'],
  ['mca', 'postgraduate', 'minimum_percentage_reserved', 'obc_ebc', 'all', 45, 'at least forty five per cent in case of candidates of Reserved Categories']
].map(([programmeId, routeId, fieldKey, categoryId, genderScope, percentage, anchor]) => ({
  factType: 'eligibility_rule', topicKey: 'eligibility', fieldKey, programmeId, routeId,
  categoryId, genderScope,
  typed: { criterionCode: fieldKey, valueKind: 'percentage', comparisonOperator: 'gte', percentageValue: percentage },
  evidence: [{ sourceId: HUB, anchor, after: sectionMarker(programmeId, routeId) }]
}));

const qualificationSpecs = () => [
  ['btech', 'first_year', 'hsc_subjects', 'subject', 'Physics and Mathematics', 'Physics and Mathematics as compulsory subjects'],
  ['btech', 'direct_second_year', 'diploma_qualification', 'qualification', 'Diploma in Engineering and Technology', 'Passed Diploma Course in Engineering and Technology'],
  ['btech', 'direct_second_year', 'bsc_mathematics_route', 'qualification', 'B.Sc. with HSC Mathematics', 'Passed B.Sc. Degree from a University Grants Commission'],
  ['btech', 'direct_second_year', 'dvoc_route', 'qualification', 'D.Voc. in same or allied sector', 'Passed D.Voc. Stream in the same or allied sector'],
  ['mtech', 'postgraduate', 'bachelor_qualification', 'qualification', 'Relevant Bachelor Degree in Engineering, Technology or Pharmacy', 'Passed Bachelor Degree in the relevant field of Engineering and Technology or Pharmacy'],
  ['bba', 'first_year', 'qualifying_examination', 'qualification', '10+2 examination', 'Eligibility Criteria First Year Under Graduate Courses in Management'],
  ['bca', 'first_year', 'qualifying_examination', 'qualification', '10+2 examination', 'Eligibility Criteria First Year Under Graduate Courses in Computer Application'],
  ['mba', 'postgraduate', 'qualifying_examination', 'qualification', 'Minimum three-year Bachelor Degree', 'Passed minimum three year Bachelor’s Degree'],
  ['mca', 'postgraduate', 'qualifying_examination', 'qualification', 'Recognized graduation degree', 'Passed any graduation degree']
].map(([programmeId, routeId, fieldKey, valueKind, textValue, anchor]) => ({
  factType: 'eligibility_rule', topicKey: 'eligibility', fieldKey, programmeId, routeId,
  typed: { criterionCode: fieldKey, valueKind, comparisonOperator: 'in', textValue },
  evidence: [{ sourceId: HUB, anchor, after: sectionMarker(programmeId, routeId) }]
}));

const examSpecs = () => [
  ['btech', 'first_year', 'mht_cet', 'accepted', 'appeared in all the subjects in CET'],
  ['btech', 'first_year', 'jee_main', 'alternative', 'non zero positive score in JEE (Main)'],
  ['mtech', 'postgraduate', 'gate', 'accepted', 'Graduates Aptitude Test in Engineering (GATE)'],
  ['bba', 'first_year', 'mah_bba_bca_cet', 'accepted', 'MAH - BCA/BBA/BMS/BBM CET'],
  ['bba', 'first_year', 'cuet_ug', 'alternative', 'Common University Entrance Test (CUET) Under Graduate (UG)'],
  ['bca', 'first_year', 'mah_bba_bca_cet', 'accepted', 'MAH - BCA/BBA/BMS/BBM CET'],
  ['bca', 'first_year', 'cuet_ug', 'alternative', 'Common University Entrance Test (CUET) Under Graduate (UG)'],
  ['mba', 'postgraduate', 'mah_mba_mms_cet', 'accepted', 'MAH MBA/MMS-CET 2026'],
  ['mca', 'postgraduate', 'mah_mca_cet', 'accepted', 'MAH-MCA CET 2026']
].map(([programmeId, routeId, examId, requirementType, anchor]) => ({
  factType: 'entrance_exam_requirement', topicKey: 'entrance_exam', fieldKey: examId,
  programmeId, routeId,
  typed: { examId, requirementType, scoreRequirement: 'valid_score', examAcademicYear: ACTIVE_YEAR },
  evidence: [{ sourceId: HUB, anchor, after: sectionMarker(programmeId, routeId) }]
}));

function feeSpecs() {
  const programmeConfig = {
    btech: ['btech', 'first_year', 'MSB', 'OMB'], dsy: ['btech', 'direct_second_year', 'MSB', 'OMB'],
    mtech: ['mtech', 'postgraduate', 'RTMNU', 'OTHER'], bba: ['bba', 'first_year', 'MSB', 'OMB'],
    bca: ['bca', 'first_year', 'MSB', 'OMB'], mba: ['mba', 'postgraduate', 'RTMNU', 'OTHER'],
    mca: ['mca', 'postgraduate', 'RTMNU', 'OTHER']
  };
  const result = [];
  for (const [feeKey, sourceRows] of Object.entries(feeRows)) {
    const [programmeId, routeId, boardA, boardB] = programmeConfig[feeKey];
    for (const values of sourceRows) {
      const [categoryId, genderScope, tuition, development, fullFee, caution, otherA, otherB, totalA, totalB] = values;
      const rowLabel = categoryId === 'all_categories' ? 'I YR' :
        categoryId === 'open_oms' ? 'OPEN/OMS' :
        categoryId === 'obc_ebc' && genderScope === 'female' ? 'OBC/EBC (GIRLS)' :
        categoryId === 'obc_ebc' ? 'OBC/EBC' :
        categoryId === 'sc_st' ? 'SC/ST' : categoryId === 'vj_nt_sbc' ? 'VJ/NT/SBC' : 'TFWS';
      const anchor = feeKey === 'mtech'
        ? `| ${rowLabel} | ${tuition}.00 | ${development} | ${fullFee} |`
        : `| ${rowLabel} | ${tuition} | ${development} | ${fullFee} |`;
      const components = [
        ['tuition_fee', tuition], ['development_fee', development], ['full_fee', fullFee],
        ['caution_money', caution], [`other_fee_${boardA.toLowerCase()}`, otherA],
        [`other_fee_${boardB.toLowerCase()}`, otherB], [`total_amount_${boardA.toLowerCase()}`, totalA],
        [`total_amount_${boardB.toLowerCase()}`, totalB]
      ];
      for (const [componentCode, amount] of components) {
        const evidence = [{ sourceId: HUB, anchor, after: feeSectionMarker(feeKey),
          requiredTokens: [String(amount)] }];
        if (categoryId === 'open_oms' && feeKey === 'btech'
            && ['tuition_fee', 'development_fee', 'full_fee'].includes(componentCode)) {
          const fraAnchor = componentCode === 'tuition_fee' ? '1,38,261/-'
            : componentCode === 'development_fee' ? '20,739/-' : '1,59,000/-';
          evidence.push({ sourceId: 'svpcet-fra-fee-structure-2026-27', anchor: fraAnchor });
        }
        if (feeKey === 'mtech' && ['tuition_fee', 'development_fee', 'full_fee'].includes(componentCode)) {
          const fraAnchor = componentCode === 'tuition_fee' ? '39,076/-'
            : componentCode === 'development_fee' ? '4,924/-' : '44,000/-';
          evidence.push({ sourceId: 'svpcet-fra-fee-structure-2026-27', anchor: fraAnchor });
        }
        result.push({
          factType: 'fee_component', topicKey: 'fees', fieldKey: componentCode,
          programmeId, routeId, categoryId, genderScope,
          typed: { feeKey, rowLabel, componentCode, amount, currencyCode: 'INR',
            paymentFrequency: 'annual', refundable: componentCode === 'caution_money', mandatory: true },
          evidence
        });
      }
    }
  }
  return result;
}

const documentSpecs = () => [
  ['btech', 'first_year', 'ssc_marksheet', 'S.S.C. (Std. X) mark sheet.'],
  ['btech', 'first_year', 'hsc_marksheet', 'H.S.C. (Std. XII) mark sheet.'],
  ['btech', 'first_year', 'entrance_scorecard', 'MHT-CET / JEE Mains (Paper 1) score card 2026'],
  ['btech', 'first_year', 'leaving_certificate', 'School leaving certificate after passing H.S.C.'],
  ['btech', 'first_year', 'domicile', 'Certificate of the Domicile of Maharashtra state'],
  ['btech', 'first_year', 'nationality', 'Indian Nationality (for all candidates'],
  ['btech', 'first_year', 'category_documents', 'Caste Certificate, Caste Validity and Non-Creamy Layer'],
  ['btech', 'first_year', 'migration', 'Migration Certificate (for other than Maharashtra State Board)'],
  ['btech', 'first_year', 'eligibility_certificate', 'Eligibility certificate from RTM Nagpur University'],
  ['btech', 'first_year', 'proforma_o', "Proforma – 'O'"],
  ['btech', 'direct_second_year', 'diploma_marksheets', 'Mark sheets of all semesters of diploma.'],
  ['btech', 'direct_second_year', 'diploma_award', 'Diploma Awarded by MSBTE.'],
  ['btech', 'direct_second_year', 'equivalence', 'Equivalence Certificate (for candidates other than M.S.B.T.E.)'],
  ['btech', 'direct_second_year', 'baptism_or_proforma_o', 'Baptism certificate (only for Christian Students)']
].map(([programmeId, routeId, documentCode, anchor]) => ({
  factType: 'required_document', topicKey: 'documents', fieldKey: documentCode,
  programmeId, routeId,
  typed: { documentCode, documentName: compact(anchor.replace(/[.()]$/g, '')), requirementLevel: 'required',
    originalRequired: true, attestedCopyRequired: false, copyCount: null },
  evidence: [{ sourceId: HUB, anchor }]
}));

const dateSpecs = () => [
  ['all_programmes', null, null, 'full_refund_cancellation_deadline', '2026-09-13T17:00:00+05:30', true, '13/9/2026', 'svpcet-admission-activity-schedule-2026-08-21'],
  ['all_programmes', null, null, 'all_admission_cutoff', '2026-09-15T17:00:00+05:30', true, '15/09/2026 Up to 05:00 P.M.', 'svpcet-admission-activity-schedule-2026-08-21'],
  ['phd_pet_application_open', 'phd', 'research', 'pet_application_open', '2026-04-01T00:00:00+05:30', false, '01/04/2026', 'svpcet-pet-2026-timetable'],
  ['phd_pet_application_deadline', 'phd', 'research', 'pet_application_deadline', '2026-04-12T23:59:59+05:30', true, '12/04/2026', 'svpcet-pet-2026-timetable'],
  ['phd_pet_eligible_list', 'phd', 'research', 'pet_eligible_list', '2026-04-13T00:00:00+05:30', false, '13/04/2026', 'svpcet-pet-2026-timetable'],
  ['phd_pet_final_eligible_list', 'phd', 'research', 'pet_final_eligible_list', '2026-04-15T00:00:00+05:30', false, '15/04/2026', 'svpcet-pet-2026-timetable'],
  ['phd_pet_exam', 'phd', 'research', 'pet_exam', '2026-04-16T00:00:00+05:30', false, '16th April 2026', 'svpcet-pet-2026-timetable'],
  ['phd_pet_result', 'phd', 'research', 'pet_result', '2026-04-17T00:00:00+05:30', false, '17/04/2026', 'svpcet-pet-2026-timetable'],
  ['phd_vacancy_display', 'phd', 'research', 'phd_vacancy_display', '2026-07-01T00:00:00+05:30', false, '01/07/2026', 'svpcet-phd-provisional-admission-schedule-2026'],
  ['phd_application_start', 'phd', 'research', 'phd_application_start', '2026-07-06T00:00:00+05:30', false, '06/07/2026', 'svpcet-phd-provisional-admission-schedule-2026'],
  ['phd_application_deadline', 'phd', 'research', 'phd_application_deadline', '2026-07-13T23:59:59+05:30', true, '13/07/2026', 'svpcet-phd-provisional-admission-schedule-2026'],
  ['phd_rac_interview', 'phd', 'research', 'phd_rac_interview', '2026-07-18T00:00:00+05:30', false, '18/07/2026', 'svpcet-phd-provisional-admission-schedule-2026'],
  ['phd_provisional_admission_deadline', 'phd', 'research', 'phd_provisional_admission_deadline', '2026-08-05T23:59:59+05:30', true, '05/08/2026', 'svpcet-phd-provisional-admission-schedule-2026']
].map(([eventName, programmeId, routeId, eventCode, instant, isDeadline, anchor, sourceId]) => ({
  factType: 'admission_date', topicKey: 'dates', fieldKey: eventCode,
  programmeId, routeId,
  typed: { eventCode, eventName: eventName.replaceAll('_', ' '), startsAt: instant,
    endsAt: null, isDeadline, timezoneName: 'Asia/Kolkata' },
  evidence: [{ sourceId, anchor }]
}));

const contactSpecs = () => [
  ['reception_phone', 'phone', '+91 9423683433', 'Reception', 'svpcet-facility-contacts', '+91 9423683433'],
  ['accounts_phone', 'phone', '+91 7588797089', 'Account Department', 'svpcet-facility-contacts', '+91 7588797089'],
  ['placement_phone', 'phone', '+91 9112260752', 'Training & Placement', 'svpcet-facility-contacts', '+91 9112260752'],
  ['scholarship_phone', 'phone', '+91 7083111720', 'Admin Scholarship Section', 'svpcet-facility-contacts', '+91 7083111720'],
  ['admission_phone', 'phone', '+91 7743979315', 'Engineering Admission', HUB, '7743979315'],
  ['admission_email', 'email', 'admission@stvincentngp.edu.in', 'Admissions', HUB, 'admission@stvincentngp.edu.in'],
  ['phd_email', 'email', 'phd@stvincentngp.edu.in', 'Ph.D. Programme', 'svpcet-pet-2026-timetable', 'phd@stvincentngp.edu.in']
].map(([fieldKey, contactType, displayValue, contactLabel, sourceId, anchor]) => ({
  factType: 'contact_point', topicKey: 'contacts', fieldKey,
  typed: { contactType, displayValue, normalizedValue: displayValue.replace(/\s+/g, ''), contactLabel,
    purposeCode: fieldKey, isPrimary: fieldKey === 'admission_phone' },
  evidence: [{ sourceId, anchor }]
}));

function hostelSpecs() {
  const sourceId = 'svpcet-hostels';
  const result = [];
  for (const [hostelId, _name, _scope, capacity] of hostelFacts.capacities) {
    result.push({
      factType: 'hostel_capacity', topicKey: 'hostel', fieldKey: `${hostelId}_capacity`,
      typed: { hostelId, capacity, capacityType: 'residents' },
      evidence: [{ sourceId, anchor: `capacity of ${capacity}` }]
    });
  }
  for (const [feeType, amount, anchor] of hostelFacts.fees) {
    result.push({
      factType: 'hostel_fee', topicKey: 'hostel', fieldKey: feeType,
      typed: { hostelId: 'boys_hostel', feeType, amount, currencyCode: 'INR',
        paymentFrequency: feeType.includes('caution') ? 'one_time' : 'annual',
        refundable: feeType.includes('caution') },
      evidence: [{ sourceId, anchor, requiredTokens: [String(amount)] }]
    });
  }
  for (const [featureCode, anchor] of hostelFacts.features) {
    result.push({
      factType: 'hostel_feature', topicKey: 'hostel', fieldKey: featureCode,
      typed: { hostelId: 'boys_hostel', featureCode, isAvailable: true, detailText: anchor },
      evidence: [{ sourceId, anchor }]
    });
  }
  return result;
}

const phdSpecs = () => [
  ...phdVacancies.map(([branchId, vacancyCount, anchor]) => ({
    factType: 'phd_vacancy', topicKey: 'phd', fieldKey: 'department_vacancy',
    programmeId: 'phd', branchId, routeId: 'research',
    typed: { researchCentreId: `centre_${branchId}`, vacancyCount,
      vacancyAsOf: '2026-07-01', vacancyType: 'research_seat' },
    evidence: [{ sourceId: 'svpcet-phd-vacancy-status', anchor, requiredTokens: [String(vacancyCount).padStart(2, '0')] }]
  })),
  {
    factType: 'pet_exam_pattern', topicKey: 'phd_pet', fieldKey: 'pet_2026_pattern',
    programmeId: 'phd', routeId: 'research',
    typed: { examId: 'svpcet_pet', totalQuestions: 100, totalMarks: 100,
      durationMinutes: 180, qualifyingPercentage: null, negativeMarking: null, paperCode: 'SECTION_A_AND_B' },
    evidence: [{ sourceId: 'svpcet-pet-exam-pattern', anchor: 'maximum 100 marks and be divided in two sections', requiredTokens: ['90 minutes', '50 marks'] }]
  },
  {
    factType: 'phd_regulation', topicKey: 'phd', fieldKey: 'pet_exam_mode',
    programmeId: 'phd', routeId: 'research',
    typed: { researchCentreId: null, regulationCode: 'pet_exam_mode', valueKind: 'text',
      textValue: 'Campus-based online proctored mode', unitCode: null },
    evidence: [{ sourceId: 'svpcet-pet-exam-pattern', anchor: 'online proctored mode' }]
  },
  {
    factType: 'phd_regulation', topicKey: 'phd', fieldKey: 'pet_language',
    programmeId: 'phd', routeId: 'research',
    typed: { researchCentreId: null, regulationCode: 'pet_language', valueKind: 'text',
      textValue: 'English', unitCode: null },
    evidence: [{ sourceId: 'svpcet-pet-exam-pattern', anchor: 'conducted in English language' }]
  }
];

function allSpecs() {
  return [
    ...branchFactSpecs(), ...standaloneProgrammeSpecs(), ...eligibilitySpecs(),
    ...qualificationSpecs(), ...examSpecs(), ...feeSpecs(), ...documentSpecs(),
    ...dateSpecs(), ...contactSpecs(), ...hostelSpecs(), ...phdSpecs(), ...providedSourceSpecs
  ];
}

async function enablePublicEvidence(database, sourceId, extractedDocumentId) {
  await database.query(`UPDATE knowledge.sources SET public_retrieval = TRUE, updated_at = NOW()
    WHERE source_id = $1 AND access_class = 'public'`, [sourceId]);
  await database.query(`UPDATE knowledge.extracted_documents SET public_retrieval = TRUE
    WHERE extracted_document_id = $1 AND access_class = 'public' AND is_active`, [extractedDocumentId]);
  await database.query(`UPDATE knowledge.extracted_pages SET public_retrieval = TRUE
    WHERE extracted_document_id = $1 AND access_class = 'public'`, [extractedDocumentId]);
  await database.query(`UPDATE knowledge.extracted_tables SET public_retrieval = TRUE
    WHERE extracted_document_id = $1 AND access_class = 'public'`, [extractedDocumentId]);
}

async function ensureAuthorityRule(database, spec, evidence) {
  const priority = spec.topicKey === 'intake' && evidence.source_id.includes('aicte') ? 10
    : spec.topicKey === 'fees' && evidence.source_id.includes('fra') ? 10
      : ['dates', 'contacts', 'hostel', 'phd', 'phd_pet'].includes(spec.topicKey) ? 10 : 20;
  let result = await database.query(`
    INSERT INTO knowledge.source_authority_rules
      (topic_key, field_key, academic_year, authority_group, source_id, priority,
       institution_id, programme_id, branch_id, route_id, tie_behavior, rationale)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'conflict',$11)
    ON CONFLICT DO NOTHING
    RETURNING authority_rule_id
  `, [spec.topicKey, spec.fieldKey, spec.academicYear || ACTIVE_YEAR,
    evidence.authority_group, evidence.source_id, priority, institution.institutionId,
    spec.programmeId || null, spec.branchId || null, spec.routeId || null,
    'Stage 6 field-specific authority; lower number is stronger.']);
  if (!rows(result).length) {
    await database.query(`UPDATE knowledge.source_authority_rules
      SET priority=$6, active=TRUE, rationale=$11, updated_at=NOW()
      WHERE topic_key=$1 AND field_key=$2 AND academic_year=$3 AND authority_group=$4
        AND source_id=$5 AND institution_id IS NOT DISTINCT FROM $7
        AND programme_id IS NOT DISTINCT FROM $8 AND branch_id IS NOT DISTINCT FROM $9
        AND route_id IS NOT DISTINCT FROM $10 AND effective_from IS NULL AND effective_to IS NULL`,
    [spec.topicKey, spec.fieldKey, spec.academicYear || ACTIVE_YEAR,
      evidence.authority_group, evidence.source_id, priority, institution.institutionId,
      spec.programmeId || null, spec.branchId || null, spec.routeId || null,
      'Stage 6 field-specific authority; lower number is stronger.']);
    result = await database.query(`SELECT authority_rule_id FROM knowledge.source_authority_rules
      WHERE topic_key=$1 AND field_key=$2 AND academic_year=$3 AND authority_group=$4
        AND source_id=$5 AND institution_id IS NOT DISTINCT FROM $6
        AND programme_id IS NOT DISTINCT FROM $7 AND branch_id IS NOT DISTINCT FROM $8
        AND route_id IS NOT DISTINCT FROM $9 AND effective_from IS NULL AND effective_to IS NULL`,
    [spec.topicKey, spec.fieldKey, spec.academicYear || ACTIVE_YEAR,
      evidence.authority_group, evidence.source_id, institution.institutionId,
      spec.programmeId || null, spec.branchId || null, spec.routeId || null]);
  }
  return rows(result)[0].authority_rule_id;
}

async function createTypedValue(database, factId, spec) {
  const value = spec.typed;
  switch (spec.factType) {
    case 'sanctioned_intake':
      return database.query(`INSERT INTO knowledge.sanctioned_intake_records
        (fact_id, sanctioned_intake, approving_authority, approval_reference)
        VALUES ($1,$2,$3,$4) ON CONFLICT (fact_id) DO UPDATE SET sanctioned_intake=EXCLUDED.sanctioned_intake,
        approving_authority=EXCLUDED.approving_authority, approval_reference=EXCLUDED.approval_reference`,
      [factId, value.sanctionedIntake, value.approvingAuthority, value.approvalReference]);
    case 'programme_code':
      return database.query(`INSERT INTO knowledge.programme_codes
        (fact_id, code_type, code_value, issuing_authority, code_status)
        VALUES ($1,$2,$3,$4,$5) ON CONFLICT (fact_id) DO UPDATE SET code_value=EXCLUDED.code_value,
        issuing_authority=EXCLUDED.issuing_authority, code_status=EXCLUDED.code_status`,
      [factId, value.codeType, value.codeValue, value.issuingAuthority, value.codeStatus]);
    case 'eligibility_rule':
      return database.query(`INSERT INTO knowledge.eligibility_rules
        (fact_id, criterion_code, value_kind, comparison_operator, percentage_value, text_value, condition_data)
        VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (fact_id) DO UPDATE SET
        percentage_value=EXCLUDED.percentage_value, text_value=EXCLUDED.text_value,
        condition_data=EXCLUDED.condition_data`, [factId, value.criterionCode, value.valueKind,
        value.comparisonOperator, value.percentageValue ?? null, value.textValue ?? null, JSON.stringify({})]);
    case 'entrance_exam_requirement':
      return database.query(`INSERT INTO knowledge.entrance_exam_requirements
        (fact_id, exam_id, requirement_type, score_requirement, exam_academic_year)
        VALUES ($1,$2,$3,$4,$5) ON CONFLICT (fact_id) DO UPDATE SET
        requirement_type=EXCLUDED.requirement_type, score_requirement=EXCLUDED.score_requirement,
        exam_academic_year=EXCLUDED.exam_academic_year`, [factId, value.examId,
        value.requirementType, value.scoreRequirement, value.examAcademicYear]);
    case 'fee_component': {
      const scheduleId = `s6_fee_schedule_${value.feeKey}`;
      const rowId = `s6_fee_row_${value.feeKey}_${spec.categoryId}_${spec.genderScope || 'all'}`;
      await database.query(`INSERT INTO knowledge.fee_schedules
        (fee_schedule_id, academic_year, institution_id, programme_id, route_id, schedule_name, currency_code)
        VALUES ($1,$2,$3,$4,$5,$6,'INR') ON CONFLICT DO NOTHING`,
      [scheduleId, ACTIVE_YEAR, institution.institutionId, spec.programmeId, spec.routeId,
        `${spec.programmeId} ${spec.routeId} 2026-27 published fees`]);
      await database.query(`INSERT INTO knowledge.fee_schedule_rows
        (fee_row_id, fee_schedule_id, category_id, gender_scope, row_label)
        VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
      [rowId, scheduleId, spec.categoryId, spec.genderScope || 'all', value.rowLabel]);
      if(value.publishedTerms)await database.query('UPDATE knowledge.fee_schedule_rows SET condition_data=$2::jsonb WHERE fee_row_id=$1',
        [rowId,JSON.stringify({published_terms:value.publishedTerms})]);
      return database.query(`INSERT INTO knowledge.fee_components
        (fact_id, fee_row_id, component_code, amount, currency_code, payment_frequency, refundable, mandatory)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (fact_id) DO UPDATE SET
        amount=EXCLUDED.amount, refundable=EXCLUDED.refundable, mandatory=EXCLUDED.mandatory`,
      [factId, rowId, value.componentCode, value.amount, value.currencyCode,
        value.paymentFrequency, value.refundable, value.mandatory]);
    }
    case 'required_document':
      return database.query(`INSERT INTO knowledge.document_requirements
        (fact_id, document_code, document_name, requirement_level, original_required,
         attested_copy_required, copy_count, condition_text)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (fact_id) DO UPDATE SET
        document_name=EXCLUDED.document_name, requirement_level=EXCLUDED.requirement_level`,
      [factId, value.documentCode, value.documentName, value.requirementLevel,
        value.originalRequired, value.attestedCopyRequired, value.copyCount, value.conditionText || null]);
    case 'admission_date':
      return database.query(`INSERT INTO knowledge.admission_dates
        (fact_id, event_code, event_name, starts_at, ends_at, is_deadline, timezone_name)
        VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (fact_id) DO UPDATE SET
        starts_at=EXCLUDED.starts_at, ends_at=EXCLUDED.ends_at, is_deadline=EXCLUDED.is_deadline`,
      [factId, value.eventCode, value.eventName, value.startsAt, value.endsAt,
        value.isDeadline, value.timezoneName]);
    case 'contact_point':
      return database.query(`INSERT INTO knowledge.contact_points
        (fact_id, contact_type, display_value, normalized_value, contact_label, purpose_code, is_primary)
        VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (fact_id) DO UPDATE SET
        display_value=EXCLUDED.display_value, normalized_value=EXCLUDED.normalized_value`,
      [factId, value.contactType, value.displayValue, value.normalizedValue,
        value.contactLabel, value.purposeCode, value.isPrimary]);
    case 'hostel_capacity':
      return database.query(`INSERT INTO knowledge.hostel_capacity_records
        (fact_id, hostel_id, capacity, capacity_type) VALUES ($1,$2,$3,$4)
        ON CONFLICT (fact_id) DO UPDATE SET capacity=EXCLUDED.capacity`,
      [factId, value.hostelId, value.capacity, value.capacityType]);
    case 'hostel_fee':
      return database.query(`INSERT INTO knowledge.hostel_fee_records
        (fact_id, hostel_id, fee_type, amount, currency_code, payment_frequency, refundable)
        VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (fact_id) DO UPDATE SET amount=EXCLUDED.amount`,
      [factId, value.hostelId, value.feeType, value.amount, value.currencyCode,
        value.paymentFrequency, value.refundable]);
    case 'hostel_feature':
      return database.query(`INSERT INTO knowledge.hostel_feature_records
        (fact_id, hostel_id, feature_code, is_available, detail_text) VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT (fact_id) DO UPDATE SET is_available=EXCLUDED.is_available, detail_text=EXCLUDED.detail_text`,
      [factId, value.hostelId, value.featureCode, value.isAvailable, value.detailText]);
    case 'phd_vacancy':
      return database.query(`INSERT INTO knowledge.phd_vacancy_records
        (fact_id, research_centre_id, vacancy_count, vacancy_as_of, vacancy_type)
        VALUES ($1,$2,$3,$4,$5) ON CONFLICT (fact_id) DO UPDATE SET vacancy_count=EXCLUDED.vacancy_count,
        vacancy_as_of=EXCLUDED.vacancy_as_of`, [factId, value.researchCentreId,
        value.vacancyCount, value.vacancyAsOf, value.vacancyType]);
    case 'pet_exam_pattern':
      return database.query(`INSERT INTO knowledge.pet_exam_patterns
        (fact_id, exam_id, total_questions, total_marks, duration_minutes,
         qualifying_percentage, negative_marking, paper_code)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (fact_id) DO UPDATE SET
        total_questions=EXCLUDED.total_questions, total_marks=EXCLUDED.total_marks,
        duration_minutes=EXCLUDED.duration_minutes, paper_code=EXCLUDED.paper_code`,
      [factId, value.examId, value.totalQuestions, value.totalMarks, value.durationMinutes,
        value.qualifyingPercentage, value.negativeMarking, value.paperCode]);
    case 'phd_regulation':
      return database.query(`INSERT INTO knowledge.phd_regulations
        (fact_id, research_centre_id, regulation_code, value_kind, text_value, unit_code)
        VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (fact_id) DO UPDATE SET text_value=EXCLUDED.text_value`,
      [factId, value.researchCentreId, value.regulationCode, value.valueKind,
        value.textValue, value.unitCode]);
    default:
      throw new Error(`Unsupported Stage 6 fact type: ${spec.factType}`);
  }
}

async function recordCandidate(database, runId, spec, evidence, status, reasonCode, reasonDetail, factId = null) {
  const fingerprint = hash(JSON.stringify({ factType: spec.factType, fieldKey: spec.fieldKey,
    programmeId: spec.programmeId || null, branchId: spec.branchId || null,
    routeId: spec.routeId || null, categoryId: spec.categoryId || null,
    genderScope: spec.genderScope || 'all', typed: spec.typed, sourceId: evidence?.source_id || spec.sourceId }));
  const candidateId = `s6_candidate_${fingerprint.slice(0, 24)}`;
  await database.query(`
    INSERT INTO knowledge.fact_extraction_candidates
      (candidate_id, extraction_run_id, candidate_fingerprint, fact_type, source_id,
       source_version_id, extracted_page_id, page_number, evidence_text, typed_payload,
       status, reason_code, reason_detail, promoted_fact_id, access_class)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'public')
    ON CONFLICT (candidate_id) DO UPDATE SET extraction_run_id=EXCLUDED.extraction_run_id,
      source_version_id=EXCLUDED.source_version_id, extracted_page_id=EXCLUDED.extracted_page_id,
      page_number=EXCLUDED.page_number, evidence_text=EXCLUDED.evidence_text,
      typed_payload=EXCLUDED.typed_payload, status=EXCLUDED.status, reason_code=EXCLUDED.reason_code,
      reason_detail=EXCLUDED.reason_detail, promoted_fact_id=EXCLUDED.promoted_fact_id, updated_at=NOW()
  `, [candidateId, runId, fingerprint, spec.factType, evidence?.source_id || spec.sourceId,
    evidence?.version_id || spec.sourceVersionId, evidence?.extracted_page_id || null,
    evidence?.page_number || null, evidence?.excerpt || '', JSON.stringify(spec.typed || {}),
    status, reasonCode, reasonDetail, factId]);
}

async function promoteFact(database, corpus, runId, spec) {
  const identity = factIdentity(spec);
  const evidenceMatches = [];
  for (const requirement of spec.evidence) {
    const match = findEvidence(corpus, requirement);
    if (match) evidenceMatches.push(match);
  }
  if (!evidenceMatches.length) {
    const sourcePages = corpus.get(spec.evidence[0].sourceId) || [];
    const fallback = sourcePages[0];
    await recordCandidate(database, runId, spec, fallback, 'rejected', 'EVIDENCE_NOT_MATCHED',
      `Expected evidence anchor was not found: ${compact(spec.evidence[0].anchor)}`);
    await database.query(`UPDATE knowledge.fact_evidence SET public_retrieval=FALSE
      WHERE fact_id=$1`, [identity.factId]);
    await database.query(`UPDATE knowledge.fact_assertions SET verification_status='needs_review',
      public_retrieval=FALSE, updated_at=NOW() WHERE fact_id=$1`, [identity.factId]);
    return { status: 'rejected', spec };
  }
  const existingEvidence = rows(await database.query(`SELECT fa.verification_status,
      ARRAY_AGG(DISTINCT fe.source_version_id || ':' || fe.evidence_hash)
        FILTER (WHERE fe.evidence_status='verified') AS evidence_keys,
      BOOL_AND(COALESCE(ed.is_active,FALSE)) FILTER (WHERE fe.evidence_status='verified') AS all_evidence_active
    FROM knowledge.fact_assertions fa
    LEFT JOIN knowledge.fact_evidence fe ON fe.fact_id=fa.fact_id
    LEFT JOIN knowledge.extracted_pages ep ON ep.extracted_page_id=fe.extracted_page_id
    LEFT JOIN knowledge.extracted_documents ed ON ed.extracted_document_id=ep.extracted_document_id
    WHERE fa.fact_id=$1 GROUP BY fa.verification_status`, [identity.factId]))[0];
  const existingEvidenceKeys = new Set(existingEvidence?.evidence_keys || []);
  if (existingEvidence?.verification_status === 'verified' && existingEvidence?.all_evidence_active
      && evidenceMatches.every((evidence) => existingEvidenceKeys.has(`${evidence.version_id}:${hash(evidence.excerpt)}`))) {
    await recordCandidate(database, runId, spec, evidenceMatches[0], 'verified', null, null, identity.factId);
    return { status: 'verified', spec, factId: identity.factId,
      evidenceCount: evidenceMatches.length, reused: true };
  }
  const d = identity.dimensions;
  await database.query(`
    INSERT INTO knowledge.fact_scopes
      (fact_scope_id, scope_fingerprint, fact_type, topic_key, field_key, academic_year,
       institution_id, programme_id, branch_id, route_id, category_id, gender_scope,
       domicile_scope, minority_scope, access_class, provenance)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'public',$15)
    ON CONFLICT (fact_scope_id) DO UPDATE SET updated_at=NOW(), provenance=EXCLUDED.provenance
  `, [identity.scopeId, identity.scopeFingerprint, d.factType, d.topicKey, d.fieldKey,
    d.academicYear, d.institutionId, d.programmeId, d.branchId, d.routeId, d.categoryId,
    d.genderScope, d.domicileScope, d.minorityScope,
    JSON.stringify({ pipeline: PIPELINE_VERSION, noModelMemory: true })]);
  await database.query(`
    INSERT INTO knowledge.fact_assertions
      (fact_id, fact_scope_id, value_fingerprint, record_status, verification_status,
       conflict_status, access_class, public_retrieval, confidence, provenance)
    VALUES ($1,$2,$3,'current','candidate_unverified',$4,'public',FALSE,1.0,$5)
    ON CONFLICT (fact_id) DO UPDATE SET verification_status='candidate_unverified',
      public_retrieval=FALSE, conflict_status=EXCLUDED.conflict_status, updated_at=NOW()
  `, [identity.factId, identity.scopeId, identity.valueFingerprint,
    spec.conflictStatus || 'none', JSON.stringify({ pipeline: PIPELINE_VERSION, extraction: 'deterministic' })]);
  await createTypedValue(database, identity.factId, spec);
  await database.query('DELETE FROM knowledge.fact_authority_assessments WHERE fact_id=$1', [identity.factId]);
  await database.query('DELETE FROM knowledge.fact_evidence WHERE fact_id=$1', [identity.factId]);
  for (let index = 0; index < evidenceMatches.length; index += 1) {
    const evidence = evidenceMatches[index];
    await enablePublicEvidence(database, evidence.source_id, evidence.extracted_document_id);
    const evidenceId = `s6_evidence_${hash(`${identity.factId}:${evidence.version_id}:${evidence.page_number}:${index}`).slice(0, 24)}`;
    await database.query(`
      INSERT INTO knowledge.fact_evidence
        (fact_evidence_id, fact_id, source_version_id, evidence_role, evidence_status,
         locator_key, page_number, section_label, evidence_hash, access_class,
         public_retrieval, provenance, extracted_page_id, evidence_text)
      VALUES ($1,$2,$3,$4,'verified',$5,$6,$7,$8,'public',FALSE,$9,$10,$11)
      ON CONFLICT (fact_evidence_id) DO UPDATE SET evidence_status='verified',
        evidence_hash=EXCLUDED.evidence_hash, extracted_page_id=EXCLUDED.extracted_page_id,
        evidence_text=EXCLUDED.evidence_text, provenance=EXCLUDED.provenance,
        public_retrieval=FALSE
    `, [evidenceId, identity.factId, evidence.version_id, index === 0 ? 'primary' : 'supporting',
      `page:${evidence.page_number}:anchor:${slug(evidence.anchor).slice(0, 60)}`,
      evidence.page_number, spec.sectionLabel || null, hash(evidence.excerpt),
      JSON.stringify({ sourceId: evidence.source_id, pipeline: PIPELINE_VERSION }),
      evidence.extracted_page_id, evidence.excerpt]);
    const authorityRuleId = await ensureAuthorityRule(database, spec, evidence);
    const assessmentId = `s6_assessment_${hash(`${identity.factId}:${evidence.version_id}:${authorityRuleId}`).slice(0, 24)}`;
    await database.query(`
      INSERT INTO knowledge.fact_authority_assessments
        (authority_assessment_id, fact_id, source_version_id, authority_rule_id,
         priority_snapshot, assessment_outcome, is_controlling, assessor_version, provenance)
      SELECT $1,$2,$3,$4,priority,'supports',TRUE,$5,$6
      FROM knowledge.source_authority_rules WHERE authority_rule_id=$4
      ON CONFLICT (authority_assessment_id) DO UPDATE SET assessed_at=NOW(),
        priority_snapshot=EXCLUDED.priority_snapshot, provenance=EXCLUDED.provenance
    `, [assessmentId, identity.factId, evidence.version_id, authorityRuleId,
      PIPELINE_VERSION, JSON.stringify({ deterministic: true })]);
  }
  await database.query(`UPDATE knowledge.fact_authority_assessments faa
    SET is_controlling = faa.priority_snapshot = (
      SELECT MIN(inner_faa.priority_snapshot)
      FROM knowledge.fact_authority_assessments inner_faa
      WHERE inner_faa.fact_id = faa.fact_id AND inner_faa.assessment_outcome = 'supports'
    )
    WHERE faa.fact_id=$1`, [identity.factId]);
  await database.query(`UPDATE knowledge.fact_assertions SET verification_status='verified',
    public_retrieval=$2, updated_at=NOW() WHERE fact_id=$1`,
  [identity.factId, (spec.conflictStatus || 'none') === 'none']);
  await database.query(`UPDATE knowledge.fact_evidence SET public_retrieval=$2
    WHERE fact_id=$1`, [identity.factId, (spec.conflictStatus || 'none') === 'none']);
  await recordCandidate(database, runId, spec, evidenceMatches[0], 'verified', null, null, identity.factId);
  return { status: 'verified', spec, factId: identity.factId, evidenceCount: evidenceMatches.length };
}

export async function extractVerifiedFacts(database,{specs:requestedSpecs}={}) {
  const corpus = await loadEvidenceCorpus(database);
  await seedDimensions(database);
  const eligibleSourceCount = rows(await database.query(`SELECT COUNT(*)::int AS count FROM knowledge.sources
    WHERE access_class='public' AND classification IN ('current','historical','reference')`))[0].count;
  const activeSourceCount = corpus.size;
  const runId = `stage6_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  await database.query(`INSERT INTO knowledge.fact_extraction_runs
    (extraction_run_id,pipeline_version,academic_year,eligible_source_count,active_source_count)
    VALUES ($1,$2,$3,$4,$5)`, [runId, PIPELINE_VERSION, ACTIVE_YEAR, eligibleSourceCount, activeSourceCount]);
  const outcomes = [];
  try {
    const specs = requestedSpecs || allSpecs();
    const concurrency = 8;
    for (let index = 0; index < specs.length; index += concurrency) {
      const batch = specs.slice(index, index + concurrency);
      outcomes.push(...await Promise.all(batch.map((spec) => promoteFact(database, corpus, runId, spec))));
    }
    for (const [factType, sourceId, reasonCode, reasonDetail] of requestedSpecs?[]:deferredCandidates) {
      const page = (corpus.get(sourceId) || [])[0];
      const status = reasonCode.includes('CONFLICT') ? 'conflict' :
        reasonCode.includes('AMBIGUOUS') ? 'low_confidence' : 'rejected';
      const spec = { factType, fieldKey: reasonCode.toLowerCase(), topicKey: factType,
        sourceId, sourceVersionId: page?.version_id, typed: { deferred: true, reasonCode } };
      if (page) await recordCandidate(database, runId, spec, page, status, reasonCode, reasonDetail);
      outcomes.push({ status, spec });
    }
    const counts = outcomes.reduce((acc, item) => {
      acc[item.status] = (acc[item.status] || 0) + 1;
      return acc;
    }, {});
    await database.query(`UPDATE knowledge.fact_extraction_runs SET status=$2,
      candidate_count=$3,verified_count=$4,rejected_count=$5,low_confidence_count=$6,
      conflict_count=$7,completed_at=NOW(),metadata=$8 WHERE extraction_run_id=$1`,
    [runId, counts.rejected ? 'partially_succeeded' : 'succeeded', outcomes.length,
      counts.verified || 0, counts.rejected || 0, counts.low_confidence || 0,
      counts.conflict || 0, JSON.stringify({ noModelMemory: true, restrictedSourcesExcluded: true,
        extractionScope:requestedSpecs?'selected_facts':'full_catalogue' })]);
    return { runId, eligibleSourceCount, activeSourceCount, counts, outcomes };
  } catch (error) {
    await database.query(`UPDATE knowledge.fact_extraction_runs SET status='failed', completed_at=NOW(),
      metadata=metadata || $2::jsonb WHERE extraction_run_id=$1`,
    [runId, JSON.stringify({ error: error.message })]);
    throw error;
  }
}

export { ACTIVE_YEAR, PIPELINE_VERSION, allSpecs, findEvidence };
