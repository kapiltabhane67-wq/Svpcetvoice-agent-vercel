// Extraction recipes are candidates only. Nothing in this file becomes truth until
// stage6Extractor matches the value to an active official extracted source page.
export const institution = {
  institutionId: 'svpcet',
  officialName: 'St. Vincent Pallotti College of Engineering & Technology, Nagpur',
  shortName: 'SVPCET'
};

export const programmes = [
  ['btech', 'Bachelor of Technology', 'undergraduate', 'engineering'],
  ['mtech', 'Master of Technology', 'postgraduate', 'engineering'],
  ['bba', 'Bachelor of Business Administration', 'undergraduate', 'management'],
  ['bca', 'Bachelor of Computer Applications', 'undergraduate', 'computer_applications'],
  ['mba', 'Master of Business Administration', 'postgraduate', 'management'],
  ['mca', 'Master of Computer Applications', 'postgraduate', 'computer_applications'],
  ['phd', 'Doctor of Philosophy', 'doctoral', 'research']
].map(([programmeId, canonicalName, awardLevel, programmeFamily]) => ({
  programmeId, canonicalName, awardLevel, programmeFamily
}));

export const btechBranches = [
  ['computer_science_engineering', 'Computer Science and Engineering', '0417424210', 120],
  ['mechanical_engineering', 'Mechanical Engineering', '0417461210', 60],
  ['electrical_engineering', 'Electrical Engineering', '0417429310', 60],
  ['electronics_telecommunication', 'Electronics & Telecommunication Engineering', '0417437210', 60],
  ['information_technology', 'Information Technology', '0417424610', 60],
  ['civil_engineering', 'Civil Engineering', '0417419110', 60],
  ['data_science', 'Computer Science & Engineering (Data Science)', '0417491210', 60],
  ['artificial_intelligence', 'Artificial Intelligence', '0417499710', 60],
  ['computer_science_business_systems', 'Computer Science and Business Systems', '0417426210', 60],
  ['cyber_security', 'Computer Science & Engineering (Cyber Security)', '0417426010', 60],
  ['industrial_iot', 'Industrial IOT', '0417426510', 60],
  ['robotics_artificial_intelligence', 'Robotics and Artificial Intelligence', '0417426610', 60]
].map(([slug, canonicalName, code, intake]) => ({
  branchId: `btech_${slug}`, programmeId: 'btech', canonicalName, code, intake
}));

export const mtechBranches = [
  ['big_data_analytics', 'Computer Science Engineering (Big Data Analytics)', '0417497310', 18],
  ['automotive_technology', 'Automotive Technology', '0417463010', 12],
  ['power_electronics_power_systems', 'Power Electronics and Power Systems', '0417439410', 12],
  ['embedded_system_vlsi', 'Embedded System and VLSI Design', '0417458310', 12],
  ['structural_engineering', 'Structural Engineering', '0417421210', 12],
  ['computer_science_ai_ml', 'Computer Science and Engineering (AI & ML)', '0417491110', 12]
].map(([slug, canonicalName, code, intake]) => ({
  branchId: `mtech_${slug}`, programmeId: 'mtech', canonicalName, code, intake
}));

export const phdBranches = [
  ['mechanical_engineering', 'Mechanical Engineering'],
  ['computer_science_engineering', 'Computer Science and Engineering'],
  ['electrical_engineering', 'Electrical Engineering'],
  ['electronics_telecommunication', 'Electronics and Telecommunication']
].map(([slug, canonicalName]) => ({
  branchId: `phd_${slug}`, programmeId: 'phd', canonicalName
}));

export const routes = [
  ['first_year', 'First Year Admission', 'first_year'],
  ['direct_second_year', 'Direct Second Year Admission', 'direct_second_year'],
  ['cap', 'Centralized Admission Process', 'cap'],
  ['institute_level', 'Institute Level Admission', 'institute_level'],
  ['christian_minority', 'Christian Minority Admission', 'minority'],
  ['postgraduate', 'Postgraduate Admission', 'other'],
  ['research', 'Ph.D. Research Admission', 'research']
].map(([routeId, canonicalName, routeKind]) => ({ routeId, canonicalName, routeKind }));

export const programmeRoutes = [
  ['btech', 'first_year'], ['btech', 'direct_second_year'], ['btech', 'cap'],
  ['btech', 'institute_level'], ['btech', 'christian_minority'],
  ['mtech', 'postgraduate'], ['mtech', 'cap'], ['mtech', 'institute_level'],
  ['bba', 'first_year'], ['bba', 'cap'], ['bba', 'institute_level'],
  ['bca', 'first_year'], ['bca', 'cap'], ['bca', 'institute_level'],
  ['mba', 'postgraduate'], ['mba', 'cap'], ['mba', 'institute_level'],
  ['mca', 'postgraduate'], ['mca', 'cap'], ['mca', 'institute_level'],
  ['phd', 'research']
].map(([programmeId, routeId]) => ({ programmeId, routeId }));

export const categories = [
  ['open_oms', 'OPEN/OMS'], ['obc_ebc', 'OBC/EBC'], ['sc_st', 'SC/ST'],
  ['vj_nt_sbc', 'VJ/NT/SBC'], ['tfws', 'TFWS'], ['all_categories', 'All categories']
].map(([categoryId, canonicalName]) => ({ categoryId, canonicalName }));

export const exams = [
  ['mht_cet', 'MHT-CET', 'State Common Entrance Test Cell, Maharashtra'],
  ['jee_main', 'JEE Main', 'National Testing Agency'],
  ['gate', 'Graduate Aptitude Test in Engineering', 'Indian Institute of Technology'],
  ['mah_bba_bca_cet', 'MAH-BCA/BBA/BMS/BBM CET', 'State Common Entrance Test Cell, Maharashtra'],
  ['cuet_ug', 'CUET UG', 'National Testing Agency'],
  ['mah_mba_mms_cet', 'MAH-MBA/MMS CET', 'State Common Entrance Test Cell, Maharashtra'],
  ['mah_mca_cet', 'MAH-MCA CET', 'State Common Entrance Test Cell, Maharashtra'],
  ['cat', 'CAT', null], ['cmat', 'CMAT', null], ['xat', 'XAT', null],
  ['atma', 'ATMA', null], ['mat', 'MAT', null], ['gmat', 'GMAT', null],
  ['svpcet_pet', 'SVPCET PET', 'SVPCET']
].map(([examId, canonicalName, conductingAuthority]) => ({ examId, canonicalName, conductingAuthority }));

export const feeRows = {
  btech: [
    ['open_oms', 'all', 138261, 20739, 159000, 10000, 700, 1200, 169700, 170200],
    ['obc_ebc', 'all', 69131, 20739, 89870, 10000, 700, 1200, 100570, 101070],
    ['obc_ebc', 'female', 0, 20739, 20739, 10000, 700, 1200, 31439, 31939],
    ['sc_st', 'all', 0, 0, 0, 10000, 700, 1200, 10700, 11200],
    ['vj_nt_sbc', 'all', 0, 20739, 20739, 10000, 700, 1200, 31439, 31939],
    ['tfws', 'all', 0, 20739, 20739, 10000, 700, 1200, 31439, 31939]
  ],
  dsy: [
    ['open_oms', 'all', 129565, 19435, 149000, 10000, 850, 1350, 159850, 160350],
    ['obc_ebc', 'all', 64783, 19435, 84218, 10000, 850, 1350, 95068, 95568],
    ['obc_ebc', 'female', 0, 19435, 19435, 10000, 850, 1350, 30285, 30785],
    ['sc_st', 'all', 0, 0, 0, 10000, 850, 1350, 10850, 11350],
    ['vj_nt_sbc', 'all', 0, 19435, 19435, 10000, 850, 1350, 30285, 30785]
  ],
  mtech: [['all_categories', 'all', 39076, 4924, 44000, 0, 700, 1200, 44700, 45200]],
  bba: [
    ['open_oms', 'all', 36000, 4000, 40000, 5000, 700, 1200, 45700, 46200],
    ['obc_ebc', 'all', 18000, 4000, 22000, 5000, 700, 1200, 27700, 28200],
    ['obc_ebc', 'female', 0, 4000, 4000, 5000, 700, 1200, 9700, 10200],
    ['sc_st', 'all', 0, 0, 0, 5000, 700, 1200, 5700, 6200],
    ['vj_nt_sbc', 'all', 0, 4000, 4000, 5000, 700, 1200, 9700, 10200],
    ['tfws', 'all', 0, 4000, 4000, 5000, 700, 1200, 9700, 10200]
  ],
  bca: [
    ['open_oms', 'all', 40500, 4500, 45000, 5000, 700, 1200, 50700, 51200],
    ['obc_ebc', 'all', 20250, 4500, 24750, 5000, 700, 1200, 30450, 30950],
    ['obc_ebc', 'female', 0, 4500, 4500, 5000, 700, 1200, 10200, 10700],
    ['sc_st', 'all', 0, 0, 0, 5000, 700, 1200, 5700, 6200],
    ['vj_nt_sbc', 'all', 0, 4500, 4500, 5000, 700, 1200, 10200, 10700],
    ['tfws', 'all', 0, 4500, 4500, 5000, 700, 1200, 10200, 10700]
  ],
  mba: [
    ['open_oms', 'all', 90909, 9091, 100000, 5000, 700, 1200, 105700, 106200],
    ['obc_ebc', 'all', 45455, 9091, 54546, 5000, 700, 1200, 60246, 60746],
    ['obc_ebc', 'female', 0, 9091, 9091, 5000, 700, 1200, 14791, 15291],
    ['sc_st', 'all', 0, 0, 0, 5000, 700, 1200, 5700, 6200],
    ['vj_nt_sbc', 'all', 0, 9091, 9091, 5000, 700, 1200, 14791, 15291],
    ['tfws', 'all', 0, 9091, 9091, 5000, 700, 1200, 14791, 15291]
  ],
  mca: [
    ['open_oms', 'all', 81818, 8182, 90000, 5000, 700, 1200, 95700, 96200],
    ['obc_ebc', 'all', 40909, 8182, 49091, 5000, 700, 1200, 54791, 55291],
    ['obc_ebc', 'female', 0, 8182, 8182, 5000, 700, 1200, 13882, 14382],
    ['sc_st', 'all', 0, 0, 0, 5000, 700, 1200, 5700, 6200],
    ['vj_nt_sbc', 'all', 0, 8182, 8182, 5000, 700, 1200, 13882, 14382],
    ['tfws', 'all', 0, 8182, 8182, 5000, 700, 1200, 13882, 14382]
  ]
};

export const hostelFacts = {
  capacities: [['girls_hostel', 'Girls Hostel', 'female', 275], ['boys_hostel', 'Boys Hostel', 'male', 450]],
  fees: [
    ['single_boarding', 40000, '| Single | 40000.00 |'], ['double_boarding', 36000, '| Double | 36000.00 |'],
    ['triple_boarding', 32000, '| Triple | 32000.00 |'],
    ['first_year_non_vegetarian_mess', 40000, '| 1st Years | 40000 | 39000 |'],
    ['first_year_vegetarian_mess', 39000, '| 1st Years | 40000 | 39000 |'],
    ['refundable_caution_deposit', 5000, 'an amount of Rs. 5000/- to be paid as the Caution Deposit']
  ],
  features: [
    ['single_double_triple', 'single, double and triple'], ['separate_mess', 'vegetarian and non-vegetarian mess'],
    ['wifi', 'Wi-Fi'], ['sports', 'Sports facility'], ['security', '24 hours security'],
    ['doctor_on_call', 'Doctor on call'], ['gymnasium', 'Gymnasium']
  ]
};

export const phdVacancies = [
  ['phd_mechanical_engineering', 9, 'Mechanical Engineering 17 09'],
  ['phd_computer_science_engineering', 10, 'Computer Science & 02 00 10 Engineering'],
  ['phd_electrical_engineering', 13, '03 Electrical Engineering 00 13'],
  ['phd_electronics_telecommunication', 8, '04 Electronics Engineering 00 08']
];

export const deferredCandidates = [
  ['cutoff', 'svpcet-admissions-hub', 'CUTOFF_DIMENSIONS_MISSING', 'No current cutoff source contains branch, category, round, seat type, candidature, quota and metric together.'],
  ['programme_duration', 'svpcet-prospectus-2026', 'OCR_TABLE_AMBIGUOUS', 'The prospectus duration row was OCR-extracted as 3/4 years and cannot safely support separate BBA/BCA durations.'],
  ['fee_component', 'svpcet-admissions-hub', 'SOURCE_INTERNAL_CONFLICT', 'DSY TFWS full fee is 19,735 while tuition plus development is 19,435.'],
  ['required_document', 'svpcet-admissions-hub', 'SOURCE_CONFLICT', 'BBA checklist wording conflicts with the programme eligibility entrance-exam wording.'],
  ['transport_fare', 'svpcet-bus-routes-2025-26', 'SOURCE_NOT_ACTIVE', 'The 2025-26 bus PDF was only partially extracted and is not an active verified evidence source.'],
  ['phd_vacancy', 'svpcet-phd-vacancy-status', 'SOURCE_INTERNAL_CONFLICT', 'Supervisor-level vacancy rows do not consistently reconcile with department totals.']
];
