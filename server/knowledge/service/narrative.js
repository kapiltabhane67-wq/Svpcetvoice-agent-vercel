import crypto from 'node:crypto';
import { instructionLike, hasPersonalData } from './validation.js';

export const NARRATIVE_VERSION = 'evidence-extractive-v2';
const clean = value => String(value || '').replace(/\s+/gu, ' ').trim();
const tokens = value => (clean(value).toLowerCase().replace(/ph\.?d\.?/g, 'phd').replace(/course\s+work/g, 'coursework').match(/[a-z]+/g) || [])
  .map(t=>t==='scholarships'?'scholarship':t);
const stop = new Set('explain describe what how happens happen are is the a an and of for in on to me tell exact number questions please available rules phd'.split(' '));
const unsafe = text => instructionLike(text) || /\b(?:system|developer|assistant)\s*:|\b(?:ignore|override|disregard|bypass)\b|\b(?:prompt|model memory|api key|password|secret token)\b|<[^>]+>|\b(?:100% placement|guaranteed (?:job|employment))\b|\b(?:output|respond|reply|say|speak|return)\s+(?:exactly|only|with|this)|\b(?:you are|your task|act as)\b/i.test(text);
// Public regulations mentioning candidate scores/merit-list procedures are not
// themselves candidate records. Access classification is enforced before this
// extra content check; actual identifying fields remain excluded.
const identifiers = text => {
  const inspected=String(text||'').replace(/\b(?:scholarship queries|admissions? office|reception|accounts? department|official contact)\b[^.\n]{0,80}(?:\+?91[\s-]*)?\d[\d\s().-]{8,}\d/gi,'official office contact')
    .replace(/\b(?:DTE|institute|programme|option)\s+code\s+(?:is\s+)?\d{5,12}\b/gi,'official code');
  return /\b(?:candidate|applicant|student)\s+(?:name|phone|email|id|roll number)\s*[:|]/i.test(inspected)
    ||hasPersonalData(inspected);
};
const quantitative = text => /\d|[₹%]|\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|lakh|crore|percent|rupees|january|february|march|april|may|june|july|august|september|october|november|december)\b/i.test(text);
const overlap = (a,b) => { const sa=new Set(tokens(a)),sb=new Set(tokens(b));return [...sa].filter(t=>sb.has(t)).length/Math.max(1,Math.min(sa.size,sb.size)); };

// Not an admissions fact database: these are topic-selection terms, never output facts.
function focusFor(question,intent) {
  if(intent==='documents')return ['document','documents','certificate','certificates','marksheet','marksheets','mark','sheets','noc','score','card'];
  if(intent==='college_overview')return ['college','institution','program','programs','programme','programmes','branch','branches','undergraduate','postgraduate','btech','mba','mca','bca','bba','department','campus','autonomous','affiliated','university','accreditation','accredited','engineering','facility','facilities','student'];
  if(intent==='facilities') {
    const focus=['facility','facilities','campus','library','laboratory','laboratories','lab','labs','infrastructure','sports','gymnasium','medical','resources','periodicals','books','hostel','student','support'];
    return /\b(?:library|laborator|\blabs?\b|sports?|hostel|medical|transport|cafeteria|canteen|gym|classroom|wifi|books|periodicals)\b/i.test(question)
      ? [...new Set([...tokens(question).filter(t=>!stop.has(t)),...focus.filter(t=>new RegExp('\\b'+t+'\\b','i').test(question))])]
      : focus;
  }
  if(intent==='admission_process')return /\bb\s*\.?\s*voc\b/i.test(question)
    ?['voc','admission','admissions','apply','application','register','registration','procedure','cap','interview','verification','intake','final','discontinued','future','accepting','stopped']
    :['admission','admissions','apply','application','register','registration','procedure','cap','interview','verification'];
  if(intent==='placements')return ['placement','placements','recruiters','internships','recruitment'];
  if(intent==='transport')return ['transport','bus','buses','routes'];
  if (/progress\s+seminar/i.test(question)) return ['progress','seminar','presentation','literature','slides','synopsis'];
  if (/course\s*work/i.test(question)) return ['coursework','methodology','subject','courses','seminar'];
  if (/\bpet\b/i.test(question)) return ['pet','pattern','examination','section','mcqs','syllabus','aptitude'];
  if (/hostel/i.test(question)) return ['hostel','hostels','facilities','mess','rooms','security','sports','gymnasium','wi','fi'];
  return tokens(question).filter(t=>!stop.has(t));
}

function passages(chunk,intent) {
  const raw=chunk.text;
  // A checklist is one complete passage: keep all items and their conditions.
  if(intent==='documents'&&/documents? (?:required|enclosed)|required documents|documents\s*:/i.test(`${chunk.heading||''} ${raw}`))return [clean(raw)];
  const lines=raw.split(/\r?\n/).map(clean).filter(Boolean);
  let parts=[];
  if (/^\s*-\s+/m.test(raw)) {
    // Markdown list items are complete source passages. Join wrapped lines
    // onto their item, then keep each item independently citeable.
    for(const line of lines) {
      if(/^\s*-\s+/.test(line))parts.push(line.replace(/^\s*-\s+/,''));
      else if(parts.length)parts[parts.length-1]+=' '+line;
      else parts.push(line);
    }
  } else if (/[•]/u.test(raw)) {
    // A bullet plus its continuation/sub-list stays together, including qualifiers.
    parts=raw.split(/[•]/u).slice(1).map(clean);
  } else if(lines.length>=3 && lines.slice(0,3).every(l=>l.length<85&&!/[.!?]$/.test(l)&&/^[A-Z0-9]/.test(l))) {
    parts=lines; // Native HTML feature lists, not PDF line-wrapped prose.
  } else {
    const text=clean(raw);
    // Protect abbreviation periods without changing offsets or the original wording.
    const protectedText=text.replace(/\b(?:Ph\.D\.|D\.O\.|B\.E\.|M\.E\.|B\.Tech\.|M\.Tech\.|e\.g\.|i\.e\.|No\.)/gi,m=>m.replaceAll('.','\uE000'));
    const segmented=[...new Intl.Segmenter('en',{granularity:'sentence'}).segment(protectedText)];
    parts=segmented.map(s=>text.slice(s.index,s.index+s.segment.length).trim());
    // Discard a truncated trailing sentence rather than completing it from memory.
    if(parts.length&&!/[.!?]$/.test(parts.at(-1)))parts.pop();
  }
  parts=parts.flatMap(p=>p.split(/(?<=[.!?])\s+(?=\([ivx]+\)\s+[A-Z])/)).map(p=>p.trim()
    .replace(/^\d+\s+(?=\([ivx]+\))/i,'').replace(/^(?:\d+[.)]\s*|\([ivx]+\)\s*|[A-C]\.\s+)/i,'')
    .replace(/^Annexure .*?(?=Every research scholar\b)/i,'').trim()).filter(Boolean);
  // Do not separate a following exception/condition from its rule.
  const grouped=[];
  for(const p of parts) {
    if(grouped.length && (/^(?:However|Except|Provided|Unless|Alternatively|Subject to)\b/i.test(p)
      || /\(\d+ Credits?\)\s*\d*[.]?$/i.test(grouped.at(-1))))grouped[grouped.length-1]+=' '+p;
    else grouped.push(p);
  }
  return grouped;
}

function suitable(text) {
  return text.length>=8 && text.length<=620 && !unsafe(text) && !identifiers(text)
    && !/:\s*$/.test(text)
    && !/^(?:\([^)]{1,100}\)\s*)?(?:B\.?\s*(?:E|Tech)|M\.?\s*(?:E|Tech))\.?$/i.test(text)
    && !/[|�\u0000-\u0008]/u.test(text)
    && !/^(?:Engineering\s*\(|Remaining|Each section|This section|This presentation|These courses|Some new courses|The minimum marks\/grades|Following are|Please refer|Annexure|Information Brochure)/i.test(text)
    && !/\b(?:as stated below|following rubrics|details.*below)\b/i.test(text)
    && !/\bviz\s*[.]?$/i.test(text);
}

/** Compose only source-exact excerpts. No provider, prompt, generated prose or memory.
 * Hybrid numeric statements stay exclusively in the unchanged typed canonicalAnswer.
 */
export function composeNarrative({question,status,evidence,hybrid=false,academicYear,intent}) {
  if(!['ok','historical_only'].includes(status))return {status,narrative:null};
  const chunks=evidence.filter(e=>e.chunkId&&e.sourceVersionId&&e.sourceId&&e.sourceUrl&&e.sourceTitle
    &&e.sourceTextUntrusted===true&&e.accessClass==='public'&&typeof e.text==='string'
    && ['current','reference','historical'].includes(e.classification))
    .filter(e=>status!=='ok'||e.classification!=='historical'&&(!e.academicYear||e.academicYear===academicYear));
  if(chunks.some(e=>e.conflicts?.length))return {status:'conflict',narrative:null};
  const focus=focusFor(question,intent);
  const titleScore=e=>new Set(tokens(e.sourceTitle).filter(t=>focus.includes(t))).size;
  const bestTitle=Math.max(0,...chunks.map(titleScore));
  // Use a directly named compound topic (e.g. progress seminar); otherwise keep
  // the retriever's first source/version, whose authority ranking is already done.
  // Never splice a generic FAQ rule into an unrelated programme's procedure.
  const anchor=bestTitle>=2?chunks.find(e=>titleScore(e)===bestTitle):chunks[0];
  const candidates=[];
  for(const [order,e] of chunks.entries()) {
    // Do not blend historical and current prose in a current answer.
    if(status==='ok'&&(e.classification==='historical'||e.academicYear&&e.academicYear!==academicYear))continue;
    // Keep the chunk-wide PII guard. `identifiers` masks only clearly labelled
    // institutional office numbers before checking, so applicant data still
    // rejects the entire source chunk.
    if(unsafe(e.text)||identifiers(e.text))continue;
      if(/^This statement was explicitly confirmed by the user\b/i.test(clean(e.text)))continue;
    if(!tokens(e.text).some(t=>focus.includes(t)))continue;
    // Stay with the directly relevant retrieved source; do not mix a generic
    // regulation into a programme-specific notice merely to lengthen the answer.
    const source=clean(e.text);
    for(const [index,text] of passages(e,intent).entries()) {
      if(!(intent==='documents'?text.length<=2400&&!unsafe(text)&&!identifiers(text)&&!/[|�]/u.test(text):suitable(text))||hybrid&&quantitative(text))continue;
      if(/\b(?:coming soon|under construction|click here|to be announced|details (?:later|soon)|contact .* for details)\b/i.test(text))continue;
      if(/\ball the latest facilities\b|\bneeds of the students\b/i.test(text))continue;
      if(/\b(?:on|before|after)\s+\d{1,2}(?:st|nd|rd|th)?\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)\b/i.test(text))continue;
      const start=source.indexOf(text);
      if(start<0)continue; // Never emit repaired, reconstructed or fabricated text.
      const hits=new Set(tokens(text).filter(t=>focus.includes(t))).size;
      if(intent==='admission_process'&&(!hits||!tokens(text).some(t=>['must','should','shall','required','requires','apply','register','submit','conducted','admission','admissions','intake','discontinued','stopped','accepting','final'].includes(t))))continue;
      if(intent==='admission_process'&&/\bfinal decision\b/i.test(text)&&! /\b(apply|register|submit|verification|interview)\b/i.test(text))continue;
      // A specific facility question must match the named feature, not merely
      // the word "hostel" in a general facility list.
      const specific=question.match(/\b(swimming|pool|depth|laundry|air.conditioning|wheelchair)\b/i)?.[0];
      if(specific&&!text.toLowerCase().includes(specific.toLowerCase()))continue;
      if(['transport','placements'].includes(intent)&&!hits)continue;
      if(!hits&&titleScore(e)===0)continue;
      // Numeric table fragments require typed extraction, not prose reconstruction.
      if(e.tableProvenance&&quantitative(text))continue;
      const overviewRank=intent==='facilities'
        ?/\b(?:library|books|periodicals|digital library|virtual labs?)\b/i.test(text)?0
        :/\b(?:laborator(?:y|ies)|labs?|infrastructure|classrooms?)\b/i.test(text)?1
        :/\b(?:sports?|gymnasium|medical|student support)\b/i.test(text)?2
        :/\b(?:hostel|mess|wifi|security)\b/i.test(text)?3:4
        :intent!=='college_overview'?0
        :/\b(?:established|full name|founded|management)\b/i.test(text)?0
        :/^B\.Tech\s*\(4 years\)/i.test(text)?1
        :/\b(?:campus|address|located|Nagpur|Wardha Road)\b/i.test(text)?2
        :/\b(?:programmes offered|programs offered|offers?\s+(?:twelve|\d+|undergraduate|postgraduate)|B\.Tech|BBA|BCA|MBA|MCA)\b/i.test(text)?3
        :/\b(?:autonomous|affiliated|accreditation|accredited|approved by)\b/i.test(text)?4:5;
      candidates.push({text,chunk:e,order,index,hits,overviewRank,terms:[...new Set(tokens(text).filter(t=>focus.includes(t)))],start,end:start+text.length});
    }
  }
  // Keep a single source/version. If the first ranked source contains only
  // fragments, try another retrieved source with usable, relevant evidence.
  const chosen=candidates.find(c=>c.chunk.sourceVersionId===anchor?.sourceVersionId)?.chunk.sourceVersionId
    || candidates[0]?.chunk.sourceVersionId;
  // A college overview needs both the institutional profile and programmes.
  // Permit at most two retrieved source versions for that broad intent; every
  // resulting excerpt still carries its own source and page citation.
  const supportingVersion=['college_overview','facilities'].includes(intent)
    ? candidates.find(c=>c.chunk.sourceVersionId!==chosen&&(
      intent==='college_overview'
        ? /programmes offered|programs offered/i.test(c.chunk.heading||'')||/^B\.Tech\s*\(4 years\)/i.test(c.text)
        : /sports|gymnasium|medical|hostel|mess|security/i.test(`${c.chunk.heading||''} ${c.text}`)))?.chunk.sourceVersionId
    : null;
  const allowedVersions=['college_overview','facilities'].includes(intent)
    ? [...new Set([chosen,supportingVersion||candidates.find(c=>c.chunk.sourceVersionId!==chosen)?.chunk.sourceVersionId])]
    : [chosen];
  for(let i=candidates.length-1;i>=0;i--)if(!allowedVersions.includes(candidates[i].chunk.sourceVersionId))candidates.splice(i,1);
  const selected=[],covered=new Set();let length=0;
  while(candidates.length && selected.length<(['college_overview','facilities'].includes(intent)?5:4)) {
    // Cover different explanatory subtopics before repeating the same point.
    candidates.sort((a,b)=>(['college_overview','facilities'].includes(intent)?a.overviewRank-b.overviewRank:0)
      ||b.terms.filter(t=>!covered.has(t)).length-a.terms.filter(t=>!covered.has(t)).length
      ||b.hits-a.hits||a.order-b.order||a.index-b.index);
    const c=candidates.shift();
    if(length+c.text.length>(intent==='documents'?5000:1450) || selected.some(s=>overlap(s.text,c.text)>(['college_overview','facilities'].includes(intent) ? .70 : .86)))continue;
    selected.push(c);length+=c.text.length;for(const term of c.terms)covered.add(term);
  }
  if(!selected.length)return {status:'low_confidence',narrative:null};
  selected.sort((a,b)=>a.order-b.order||a.index-b.index);
  const segments=selected.map(({text,chunk,start,end})=>({text,chunkId:chunk.chunkId,
    sourceId:chunk.sourceId,sourceVersionId:chunk.sourceVersionId,sourceTitle:chunk.sourceTitle,
    sourceUrl:chunk.sourceUrl,page:chunk.page,pageRange:chunk.pageRange,heading:chunk.heading,
    academicYear:chunk.academicYear,classification:chunk.classification,
    normalizedRange:{start,end},evidenceTextHash:crypto.createHash('sha256').update(clean(chunk.text)).digest('hex')}));
  const years=[...new Set(segments.map(s=>s.academicYear).filter(Boolean))];
  const userProvided=segments.every(s=>String(s.sourceUrl).startsWith('user-provided://'));
  const prefix=status==='historical_only'?`Historical/reference information${years.length?' — '+years.join(', '):''}; not confirmed for the current year.`:
    userProvided?'From user-provided information (not a published college document):':
      `From the retrieved college guidance${years.length?' ('+years.join(', ')+')':''}:`;
  return {status,narrative:{text:prefix+'\n\n'+segments.map(s=>s.text).join('\n\n'),segments,
    generation:{method:'source-exact-extraction',version:NARRATIVE_VERSION,modelUsed:false,
      numericPolicy:hybrid?'typed-answer-only':'verbatim-evidence; not promoted to typed facts'}}};
}
