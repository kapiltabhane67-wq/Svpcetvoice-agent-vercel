const ADMISSIONS_HUB = 'https://www.stvincentngp.edu.in/admissions';
const NOTICE_BOARD = 'https://stvincentngp.edu.in/pages/admission-2026-notice-board';
const PHD_CENTER = 'https://stvincentngp.edu.in/pages/phd-research-center';
const MANDATORY_DISCLOSURES = 'https://stvincentngp.edu.in/pages/mandatory-disclosures';

export const phdDepartments = Object.freeze([
  'Mechanical Engineering',
  'Computer Science and Engineering',
  'Electrical Engineering',
  'Electronics and Telecommunication Engineering'
]);

const candidate = (data) => Object.freeze({
  bootstrapPages: [31, 32, 33],
  bootstrapArtifactRole: 'candidate_manifest_only',
  classification: 'current',
  accessClass: 'public',
  publicRetrieval: false,
  academicYear: '2026-27',
  publicationDate: null,
  authorityGroup: 'official_svpcet',
  discoveryPage: ADMISSIONS_HUB,
  discoverySection: 'Admissions',
  appliesTo: [],
  expectedKind: 'html',
  allowGoogleForm: false,
  ...data
});

export const sourceCandidates = Object.freeze([
  candidate({ id: 'svpcet-admissions-hub', title: 'Admissions hub', url: ADMISSIONS_HUB, purpose: 'All programmes, fees, eligibility, documents, scholarship links, request forms and enquiry.' }),
  candidate({ id: 'svpcet-admission-2026-notice-board', title: 'Admission 2026 Notice Board', url: NOTICE_BOARD, purpose: 'Live college notice-board entry point.', discoverySection: 'Admission 2026 Notice Board' }),
  candidate({ id: 'svpcet-admission-activity-schedule-2026-08-21', title: 'Admission Activity Schedule (21 Aug 2026)', url: 'https://stvincentngp.edu.in/documents/admission/Admission%20Activity%20Schedule%2021%20Aug%202026.pdf', purpose: 'CAP and ILQ activity timeline and deadlines.', expectedKind: 'pdf', publicationDate: '2026-08-21', discoveryPage: NOTICE_BOARD, discoverySection: 'Admission activity schedule' }),
  candidate({ id: 'svpcet-fra-fee-structure-2026-27', title: 'FRA Fee Structure 2026-27', url: 'https://stvincentngp.edu.in/documents/pages/Fee-Structure-2026-2027.pdf', purpose: 'Engineering and M.Tech approved base fees.', expectedKind: 'pdf', discoveryPage: MANDATORY_DISCLOSURES, discoverySection: 'Fee Regulating Authority' }),
  candidate({ id: 'svpcet-aicte-three-year-approval-2026-27', title: 'AICTE Three-Year Approval Letter 2026-27', url: 'https://stvincentngp.edu.in/documents/mandatory_disclosure/AICTE-Three-Year-Approval-Letter-2026-27.pdf', purpose: 'Approval status and institution identity.', expectedKind: 'pdf', discoveryPage: MANDATORY_DISCLOSURES, discoverySection: 'AICTE' }),
  candidate({ id: 'svpcet-aicte-eoa-report-2026-27', title: 'AICTE EoA Report 2026-27', url: 'https://stvincentngp.edu.in/documents/mandatory_disclosure/EOA-Report-2026-2027.pdf', purpose: 'Course and intake approval and BBA/BCA caveat.', expectedKind: 'pdf', discoveryPage: MANDATORY_DISCLOSURES, discoverySection: 'AICTE' }),
  candidate({ id: 'svpcet-e-brochure-2027', title: 'E-Brochure', url: 'https://www.stvincentngp.edu.in/documents/admission/SVPCET_Brochure_2027.pdf', purpose: 'Programme overview and institutional/placement marketing context.', expectedKind: 'pdf', discoverySection: 'E-Brochure' }),
  candidate({ id: 'svpcet-prospectus-2026', title: 'Prospectus 2026', url: 'https://www.stvincentngp.edu.in/documents/admission/SVPCET-Prospectus-2026.pdf', purpose: 'Approvals, programme/institution detail and academic context.', expectedKind: 'pdf', publicationDate: '2026-01-01', discoverySection: 'Prospectus' }),
  candidate({ id: 'svpcet-faq', title: 'FAQ', url: 'https://www.stvincentngp.edu.in/pages/faq', purpose: 'Campus/admission FAQs; programme-count text may be stale.', discoverySection: 'Frequently Asked Questions' }),
  candidate({ id: 'svpcet-contact-us', title: 'Contact Us', url: 'https://stvincentngp.edu.in/pages/contact-us', purpose: 'Address and central contacts.', discoverySection: 'Contact' }),
  candidate({ id: 'svpcet-facility-contacts', title: 'Facility Contacts', url: 'https://stvincentngp.edu.in/pages/facility-contact-information', purpose: 'Accounts, scholarship, placement, emergency and admissions contacts.', discoverySection: 'Facility contacts' }),
  candidate({ id: 'svpcet-hostels', title: 'Hostels', url: 'https://www.stvincentngp.edu.in/hostels', purpose: 'Current published hostel facilities and fee tables.', discoverySection: 'Hostels' }),
  candidate({ id: 'svpcet-training-placements', title: 'Training & Placements', url: 'https://stvincentngp.edu.in/training-placements', purpose: 'Career Development and placement-assistance context.', classification: 'reference', academicYear: null, discoverySection: 'Training and placements' }),
  candidate({ id: 'svpcet-bba-academic', title: 'BBA academic page', url: 'https://www.stvincentngp.edu.in/pages/bachelor-of-business-administration', purpose: 'Management programme academic context.', classification: 'reference', academicYear: null, appliesTo: ['BBA'] }),
  candidate({ id: 'svpcet-mba-academic', title: 'MBA academic page', url: 'https://www.stvincentngp.edu.in/pages/master-of-business-administration', purpose: 'Management programme academic context.', classification: 'reference', academicYear: null, appliesTo: ['MBA'] }),
  candidate({ id: 'svpcet-bca-academic', title: 'BCA academic page', url: 'https://www.stvincentngp.edu.in/pages/bachelor-of-computer-application', reacquireUrl: 'https://www.stvincentngp.edu.in/pages/bachelor-of-computer-applications', purpose: 'Computing programme academic context.', classification: 'reference', academicYear: null, appliesTo: ['BCA'] }),
  candidate({ id: 'svpcet-mca-academic', title: 'MCA academic page', url: 'https://www.stvincentngp.edu.in/pages/master-of-computer-application', reacquireUrl: 'https://www.stvincentngp.edu.in/pages/master-of-computer-applications', purpose: 'Computing programme academic context.', classification: 'reference', academicYear: null, appliesTo: ['MCA'] }),
  candidate({ id: 'svpcet-request-btech-2026-27', title: 'B.Tech request form', url: 'https://stvincentngp.edu.in/documents/admission/Admission-Request-Form-BTech-26-27.pdf', purpose: '2026-27 admission request data fields.', expectedKind: 'pdf', appliesTo: ['B.Tech First Year'] }),
  candidate({ id: 'svpcet-request-dsy-2026-27', title: 'DSY request form', url: 'https://stvincentngp.edu.in/documents/admission/Admission-Request-Form-DSY-26-27.pdf', purpose: '2026-27 DSY request data fields.', expectedKind: 'pdf', appliesTo: ['Direct Second Year B.Tech'] }),
  candidate({ id: 'svpcet-request-mtech-2026-27', title: 'M.Tech request form', url: 'https://stvincentngp.edu.in/documents/admission/Admission-Request-Form-MTech-26-27.pdf', purpose: '2026-27 M.Tech request data fields.', expectedKind: 'pdf', appliesTo: ['M.Tech'] }),
  candidate({ id: 'svpcet-request-bba-bca-2026-27', title: 'BBA/BCA request form', url: 'https://stvincentngp.edu.in/documents/admission/Admission-Request-Form-BBA-BCA-26-27.pdf', purpose: '2026-27 UG management/computing request fields.', expectedKind: 'pdf', appliesTo: ['BBA', 'BCA'] }),
  candidate({ id: 'svpcet-request-mba-mca-2026-27', title: 'MBA/MCA request form', url: 'https://stvincentngp.edu.in/documents/admission/Admission-Request-Form-MBA-MCA-26-27.pdf', purpose: '2026-27 PG management/computing request fields.', expectedKind: 'pdf', appliesTo: ['MBA', 'MCA'] }),
  candidate({ id: 'svpcet-enquiry-btech', title: 'B.Tech enquiry Google Form', url: 'https://forms.gle/FbuR9rYgByi5PrHm9', purpose: 'Admission enquiry form.', authorityGroup: 'official_linked_google_form', allowGoogleForm: true, discoverySection: 'Admission Inquiry', appliesTo: ['B.Tech First Year', 'Direct Second Year B.Tech'] }),
  candidate({ id: 'svpcet-enquiry-bba-bca', title: 'BBA/BCA enquiry Google Form', url: 'https://forms.gle/ahvLRjmnP6sYFEyt6', purpose: 'Admission enquiry form.', authorityGroup: 'official_linked_google_form', allowGoogleForm: true, discoverySection: 'Admission Inquiry', appliesTo: ['BBA', 'BCA'] }),
  candidate({ id: 'svpcet-enquiry-mba-mca', title: 'MBA/MCA enquiry Google Form', url: 'https://forms.gle/wsCmrPX9AAN4o5B36', purpose: 'Admission enquiry form.', authorityGroup: 'official_linked_google_form', allowGoogleForm: true, discoverySection: 'Admission Inquiry', appliesTo: ['MBA', 'MCA'] }),
  candidate({ id: 'svpcet-bus-routes-2025-26', title: 'Bus Route & Fees 2025-26', url: 'https://www.stvincentngp.edu.in/documents/admission/BUS-ROUTE-FEES-25-26.pdf', purpose: 'Historical route stops, times and fees.', classification: 'historical', academicYear: '2025-26', expectedKind: 'pdf', discoverySection: 'Bus route' }),
  candidate({ id: 'svpcet-course-mapping-2020-21', title: 'Course Mapping', url: 'https://www.stvincentngp.edu.in/documents/admission/Course_Mapping.pdf', purpose: 'Historical 2020-21 DSY mapping reference.', classification: 'historical', academicYear: '2020-21', expectedKind: 'pdf', appliesTo: ['Direct Second Year B.Tech'] }),
  candidate({ id: 'svpcet-admission-process-2019-20', title: 'Admission Process', url: 'https://www.stvincentngp.edu.in/documents/admission/Admission_Process.pdf', purpose: 'Historical 2019-20 CAP process reference.', classification: 'historical', academicYear: '2019-20', expectedKind: 'pdf' }),
  candidate({ id: 'svpcet-ilq-acap-process-2025-26', title: 'ILQ/ACAP Process page', url: 'https://www.stvincentngp.edu.in/pages/ilq-acap-process', purpose: 'Historical 2025-26 dates; not for current timing.', classification: 'historical', academicYear: '2025-26', discoverySection: 'ILQ/ACAP Process' }),
  candidate({ id: 'svpcet-phd-research-center', title: 'PhD Research Center', url: PHD_CENTER, purpose: 'Four research centres and linked research/admission documents.', discoveryPage: ADMISSIONS_HUB, discoverySection: 'Ph.D.', appliesTo: phdDepartments }),
  ...[
    ['svpcet-phd-process', 'PhD process', 'https://stvincentngp.edu.in/documents/pages/ssvpcet_1775124090.pdf'],
    ['svpcet-pet-exam-pattern', 'PET exam pattern', 'https://stvincentngp.edu.in/documents/pages/ssvpcet_1775124106.pdf'],
    ['svpcet-phd-progress-seminar-guidelines', 'Progress seminar guidelines', 'https://stvincentngp.edu.in/documents/pages/ssvpcet_1775124130.pdf'],
    ['svpcet-pre-phd-coursework-guidelines', 'Pre-PhD coursework guidelines', 'https://stvincentngp.edu.in/documents/pages/ssvpcet_1775124142.pdf'],
    ['svpcet-phd-direction-7-2026', 'PhD Direction 7 of 2026', 'https://stvincentngp.edu.in/documents/pages/ssvpcet_1775124254.pdf'],
    ['svpcet-phd-progress-report-format', 'Progress report format', 'https://stvincentngp.edu.in/documents/pages/ssvpcet_1775124253.pdf'],
    ['svpcet-phd-vacancy-status', 'Research centre vacancy status', 'https://stvincentngp.edu.in/documents/pages/ssvpcet_1775125790.pdf'],
    ['svpcet-pet-2026-timetable', 'PET 2026 timetable', 'https://stvincentngp.edu.in/documents/pages/ssvpcet_1775298870.pdf'],
    ['svpcet-pet-2026-results', 'PET 2026 results', 'https://stvincentngp.edu.in/documents/pages/ssvpcet_1776419930.pdf', 'restricted_pii'],
    ['svpcet-phd-provisional-admission-schedule-2026', 'Provisional PhD admission schedule', 'https://stvincentngp.edu.in/documents/pages/ssvpcet_1782989601.pdf'],
    ['svpcet-phd-eligible-candidate-list-2026', 'Eligible candidate list', 'https://stvincentngp.edu.in/documents/pages/ssvpcet_1784284831.pdf', 'restricted_pii'],
    ['svpcet-phd-bank-details', 'PhD bank details', 'https://stvincentngp.edu.in/documents/pages/ssvpcet_1785557954.pdf'],
    ['svpcet-phd-enrollment-declaration', 'PhD Enrollment Form / Declaration', 'https://stvincentngp.edu.in/documents/pages/ssvpcet_1785557981.pdf'],
    ['svpcet-phd-merit-list-2026-27', 'PhD Admissions Merit List 2026-27', 'https://stvincentngp.edu.in/documents/pages/ssvpcet_1785558168.pdf', 'restricted_pii']
  ].map(([id, title, url, accessClass = 'public']) => candidate({
    id,
    title,
    url,
    purpose: 'Ph.D. official linked source.',
    expectedKind: 'pdf',
    accessClass,
    publicRetrieval: false,
    discoveryPage: PHD_CENTER,
    discoverySection: 'Repeated under each PhD research centre department',
    appliesTo: phdDepartments
  }))
]);

export const knownSourceConflicts = Object.freeze([
  { id: 'conflict-bba-entrance-wording', topic: 'bba_entrance_documents', title: 'BBA entrance/checklist mismatch', description: 'The BBA document wording and eligibility/CET policy use different examination wording.', sourceIds: ['svpcet-admissions-hub', 'svpcet-request-bba-bca-2026-27'] },
  { id: 'conflict-bba-bca-code', topic: 'programme_code', title: 'BBA/BCA displayed code ambiguity', description: 'The college admissions content displays the same code for BBA and BCA; live CET option codes require verification.', sourceIds: ['svpcet-admissions-hub', 'svpcet-aicte-eoa-report-2026-27'] },
  { id: 'conflict-dsy-tfws-fee', topic: 'dsy_fee', title: 'DSY TFWS displayed arithmetic inconsistency', description: 'The displayed full fee conflicts with the displayed tuition and development components.', sourceIds: ['svpcet-admissions-hub', 'svpcet-fra-fee-structure-2026-27'] },
  { id: 'conflict-mtech-cap-link', topic: 'mtech_cap_url', title: 'Old M.Tech CAP URL', description: 'The college M.Tech content links to an old 2018 portal; a current CET/DTE source is required.', sourceIds: ['svpcet-admissions-hub'] },
  { id: 'conflict-ilq-dates', topic: 'ilq_dates', title: 'Current notice board vs old ILQ/ACAP dates', description: 'The ILQ/ACAP page is historical while the 2026 notice board carries current windows.', sourceIds: ['svpcet-admission-2026-notice-board', 'svpcet-ilq-acap-process-2025-26'] },
  { id: 'conflict-bus-year', topic: 'transport', title: 'Bus information is 2025-26', description: 'The currently linked bus PDF is historical and must not be represented as 2026-27.', sourceIds: ['svpcet-admissions-hub', 'svpcet-bus-routes-2025-26'] },
  { id: 'conflict-hostel-legacy', topic: 'hostel_fees', title: 'Current and legacy hostel values differ', description: 'The current /hostels page and a legacy hostel route have differing values; current invoices require confirmation.', sourceIds: ['svpcet-hostels'] },
  { id: 'conflict-historical-process-docs', topic: 'admission_process', title: 'Course mapping and admission process are historical', description: 'The linked mapping and process PDFs belong to 2020-21 and 2019-20.', sourceIds: ['svpcet-course-mapping-2020-21', 'svpcet-admission-process-2019-20'] },
  { id: 'conflict-pet-timetable-title', topic: 'phd_pet_dates', title: 'PET timetable title/date context mismatch', description: 'The timetable title includes PET 2024 wording while its dates/context are 2026.', sourceIds: ['svpcet-pet-2026-timetable'] },
  { id: 'conflict-phd-vacancy-detail', topic: 'phd_vacancy', title: 'PhD supervisor-vacancy inconsistency', description: 'At least one supervisor-level row appears inconsistent with its department total.', sourceIds: ['svpcet-phd-vacancy-status'] }
]);
