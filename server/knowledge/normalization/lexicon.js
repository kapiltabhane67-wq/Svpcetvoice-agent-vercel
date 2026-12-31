const entity = (canonical, aliases, options = {}) => Object.freeze({
  canonical,
  aliases: Object.freeze([...aliases]),
  ...options
});

export const PROGRAMMES = Object.freeze([
  entity('btech', ['b tech', 'btech', 'b tec', 'btec', 'b technology', 'bachelor of technology', 'bachelor of engineering', 'b e']),
  entity('mtech', ['m tech', 'mtech', 'master of technology']),
  entity('bba', ['bba', 'b b a', 'bachelor of business administration']),
  entity('bca', ['bca', 'b c a', 'bachelor of computer application', 'bachelor of computer applications']),
  entity('bvoc', ['b voc', 'bvoc', 'vivo', 'b vocational', 'bachelor of vocation', 'bachelor of vocational studies']),
  entity('mba', ['mba', 'm b a', 'master of business administration']),
  entity('mca', ['mca', 'm c a', 'master of computer application', 'master of computer applications']),
  entity('phd', ['phd', 'ph d', 'doctor of philosophy', 'doctoral programme', 'doctoral program'])
]);

export const BRANCHES = Object.freeze([
  entity('computer_science_engineering', [
    'cse', 'cs', 'computer', 'computer science', 'computer science engineering',
    'computer science and engineering'
  ], { programmes: ['btech', 'phd'], defaultProgramme: 'btech' }),
  entity('mechanical_engineering', ['mechanical', 'mech', 'mechanical engineering'], {
    programmes: ['btech', 'phd'], defaultProgramme: 'btech'
  }),
  entity('electrical_engineering', ['electrical', 'ee', 'electrical engineering'], {
    programmes: ['btech', 'phd'], defaultProgramme: 'btech'
  }),
  entity('electronics_telecommunication', [
    'entc', 'etc', 'e and tc', 'e tc', 'electronics telecom',
    'electronics telecommunication', 'electronics and telecommunication',
    'electronics and telecommunication engineering'
  ], { programmes: ['btech', 'phd'], defaultProgramme: 'btech' }),
  entity('information_technology', ['it', 'information technology'], {
    programmes: ['btech'], defaultProgramme: 'btech'
  }),
  entity('civil_engineering', ['civil', 'civil engineering'], {
    programmes: ['btech'], defaultProgramme: 'btech'
  }),
  entity('computer_science_data_science', [
    'computer', 'data science', 'cse ds', 'cse data science', 'computer science data science',
    'computer science engineering data science'
  ], { programmes: ['btech'], defaultProgramme: 'btech' }),
  entity('artificial_intelligence', ['artificial intelligence', 'ai'], {
    programmes: ['btech'], defaultProgramme: 'btech'
  }),
  entity('computer_science_business_systems', [
    'computer', 'csbs', 'cse business systems', 'computer science business systems',
    'computer science and business systems'
  ], { programmes: ['btech'], defaultProgramme: 'btech' }),
  entity('computer_science_cyber_security', [
    'computer', 'cyber security', 'cybersecurity', 'cse cyber security',
    'computer science cyber security'
  ], { programmes: ['btech'], defaultProgramme: 'btech' }),
  entity('industrial_iot', [
    'iiot', 'industrial iot', 'industrial internet of things'
  ], { programmes: ['btech'], defaultProgramme: 'btech' }),
  entity('robotics_artificial_intelligence', [
    'rai', 'robotics ai', 'robotics and ai', 'robotics artificial intelligence',
    'robotics and artificial intelligence', 'ai'
  ], { programmes: ['btech'], defaultProgramme: 'btech' }),
  entity('big_data_analytics', [
    'big data analytics', 'cse big data analytics', 'computer science big data analytics'
  ], { programmes: ['mtech'], defaultProgramme: 'mtech' }),
  entity('automotive_technology', ['automotive', 'automotive technology'], {
    programmes: ['mtech'], defaultProgramme: 'mtech'
  }),
  entity('power_electronics_power_systems', [
    'power electronics', 'power systems', 'power electronics and power systems'
  ], { programmes: ['mtech'], defaultProgramme: 'mtech' }),
  entity('embedded_system_vlsi', [
    'embedded system', 'embedded systems', 'vlsi', 'embedded system vlsi',
    'embedded systems and vlsi design'
  ], { programmes: ['mtech'], defaultProgramme: 'mtech' }),
  entity('structural_engineering', ['structural', 'structural engineering'], {
    programmes: ['mtech'], defaultProgramme: 'mtech'
  }),
  entity('computer_science_ai_ml', [
    'ai ml', 'ai and ml', 'artificial intelligence machine learning',
    'artificial intelligence and machine learning', 'cse ai ml', 'computer science ai ml', 'ai'
  ], { programmes: ['mtech'], defaultProgramme: 'mtech' })
]);

export const ADMISSION_ROUTES = Object.freeze([
  entity('first_year', [
    'first year', 'fy', 'first year admission', 'after 12th', '12th entry', 'regular entry'
  ], { programmes: ['btech', 'bba', 'bca'] }),
  entity('postgraduate', ['postgraduate admission', 'pg admission'], { programmes: ['mtech', 'mba', 'mca'] }),
  entity('direct_second_year', [
    'dsy', 'direct second year', 'direct 2nd year', 'lateral entry',
    'diploma entry', 'second year direct', 'diploma to degree'
  ], { programmes: ['btech'], defaultProgramme: 'btech' }),
  entity('cap', ['cap', 'cap round', 'centralized admission process', 'centralised admission process']),
  entity('institute_level', [
    'institute level', 'institute level admission', 'ilq', 'institutional quota', 'college level admission'
  ]),
  entity('christian_minority', [
    'christian minority', 'minority admission', 'minority quota'
  ]),
  entity('research', ['research admission', 'phd admission route'], {
    programmes: ['phd'], defaultProgramme: 'phd'
  })
]);

export const APPLICANT_CATEGORIES = Object.freeze([
  entity('open', ['open', 'general', 'open category']),
  entity('oms', ['oms', 'outside maharashtra', 'other state category']),
  entity('obc', ['obc', 'other backward class']),
  entity('ebc', ['ebc', 'economically backward class']),
  entity('sc', ['sc', 'scheduled caste']),
  entity('st', ['st', 'scheduled tribe']),
  entity('vj', ['vj', 'vimukta jati']),
  entity('nt', ['nt', 'nomadic tribe']),
  entity('sbc', ['sbc', 'special backward class']),
  entity('tfws', ['tfws', 'tuition fee waiver scheme', 'fee waiver seat']),
  entity('ews', ['ews', 'economically weaker section']),
  entity('pwd', ['pwd', 'persons with disability', 'person with disability']),
  entity('christian_minority', ['christian minority', 'minority christian'])
]);

export const GENDERS = Object.freeze([
  entity('female', ['female', 'girl', 'girls', 'woman', 'women', 'ladies']),
  entity('male', ['male', 'boy', 'boys', 'man', 'men'])
]);

export const DOMICILES = Object.freeze([
  entity('maharashtra', ['maharashtra domicile', 'maharashtra state', 'maharashtra candidate', 'mh domicile']),
  entity('other_state', ['other state', 'outside maharashtra', 'oms domicile']),
  entity('jammu_kashmir', ['jammu kashmir', 'j and k', 'jk candidate']),
  entity('ladakh', ['ladakh', 'ladakh candidate']),
  entity('nri', ['nri', 'non resident indian'])
]);

export const BOARDS = Object.freeze([
  entity('maharashtra_state_board', ['msb', 'maharashtra board', 'maharashtra state board', 'state board maharashtra']),
  entity('cbse', ['cbse', 'central board of secondary education']),
  entity('icse', ['icse', 'isc board', 'indian certificate of secondary education']),
  entity('other_board', ['other board', 'omb', 'other than maharashtra board'])
]);

export const CANDIDATE_TYPES = Object.freeze([
  entity('maharashtra_state', ['maharashtra state candidate', 'mh candidate', 'state candidature']),
  entity('all_india', ['all india', 'all india candidate', 'all india candidature']),
  entity('jammu_kashmir_ladakh', ['j and k ladakh', 'jk ladakh candidature']),
  entity('minority', ['minority candidate', 'christian minority candidate']),
  entity('sponsored', ['sponsored', 'sponsored candidate']),
  entity('nri', ['nri candidate', 'non resident indian candidate'])
]);

export const ENTRANCE_EXAMS = Object.freeze([
  entity('mht_cet', ['mht cet', 'mh cet', 'maharashtra cet']),
  entity('jee_main', ['jee', 'jee main', 'joint entrance examination main']),
  entity('gate', ['gate', 'graduate aptitude test in engineering']),
  entity('mah_bca_bba_bms_bbm_cet', ['mah bca bba bms bbm cet', 'bba bca cet']),
  entity('mah_mba_mms_cet', ['mah mba mms cet', 'mba cet', 'mah mba cet']),
  entity('mah_mca_cet', ['mah mca cet', 'mca cet']),
  entity('cuet_ug', ['cuet', 'cuet ug']),
  entity('cat', ['cat', 'common admission test']),
  entity('cmat', ['cmat', 'common management admission test']),
  entity('xat', ['xat']),
  entity('atma', ['atma']),
  entity('mat', ['mat', 'management aptitude test']),
  entity('gmat', ['gmat']),
  entity('svpcet_pet', ['pet', 'svpcet pet', 'phd entrance test'])
]);

export const ENTITY_DEFINITIONS = Object.freeze({
  program: PROGRAMMES,
  branch: BRANCHES,
  admissionRoute: ADMISSION_ROUTES,
  category: APPLICANT_CATEGORIES,
  gender: GENDERS,
  domicile: DOMICILES,
  board: BOARDS,
  candidateType: CANDIDATE_TYPES,
  entranceExam: ENTRANCE_EXAMS
});
