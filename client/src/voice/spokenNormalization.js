// Narrow lexical equivalences only. No fuzzy matching, missing-word repair,
// number rounding, acronym expansion, date inference or model assistance.
export const SPOKEN_NORMALIZATION_VERSION='spoken-equivalence-v1';

function tokens(value) {
  return String(value??'').normalize('NFKC').toLowerCase()
    .replace(/&/g,' and ').replace(/₹/g,' rupees ').replace(/%/g,' percent ')
    .replace(/\bprogrammes\b/g,'programs').replace(/\bprogramme\b/g,'program')
    .replace(/\b1st\s+year\b/g,'first year')
    .replace(/\b([ap])\s*\.\s*m\s*\./g,'$1m')
    // Internal alphabetic dots only: B.Tech / H.S.C. No HSC/HSE repair.
    .replace(/(?<=\p{L})\.(?=\p{L})/gu,'')
    .replace(/(?<=\d)[-–](?=\d)/g,' ')
    // Only valid Indian/international grouping separators; never merge digits
    // across whitespace, decimal points, dates or times.
    .replace(/\b\d{1,3}(?:,\d{2})*,\d{3}(?:\.\d+)?\b|\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b/g,m=>m.replaceAll(',',''))
    .match(/[\p{L}\p{N}]+(?:\.\d+)?|[+−-](?=\d)/gu)||[];
}
function canonicalCodes(canonical) {
  const source=tokens(canonical),codes=[];
  for(let i=1;i<source.length;i++)if(/^(?:code|program)$/.test(source[i-1])&&/^\d{5,15}$/.test(source[i]))codes.push(source[i]);
  return codes;
}
export function normalizeSpokenValidation(value,canonicalAnswer) {
  let source=tokens(value);
  // Code joining is allowed only for exact code strings present in canonical
  // speech, never for arbitrary counts, fees, years or a partial code match.
  for(const code of canonicalCodes(canonicalAnswer)) {
    for(let i=0;i<source.length;i++) {
      if(!/^\d+$/.test(source[i]))continue;
      let joined='';
      for(let j=i;j<source.length&&/^\d+$/.test(source[j]);j++){
        joined+=source[j];
        if(joined===code){source.splice(i,j-i+1,code);break;}
        if(joined.length>=code.length)break;
      }
    }
  }
  // Move currency labels only adjacent to an unchanged numeric token. Omission
  // or duplication of the currency label is NOT accepted.
  const out=[];
  for(let i=0;i<source.length;i++) {
    const n=/^\d+(?:\.\d+)?$/;
    if(source[i]==='rupees'&&n.test(source[i+1]||'')){out.push(`inr:${source[++i]}`);continue;}
    if(n.test(source[i])&&source[i+1]==='rupees'){out.push(`inr:${source[i]}`);i++;continue;}
    out.push(source[i]);
  }
  return out;
}
export function speechContains(transcript,fragment,canonicalAnswer) {
  const haystack=normalizeSpokenValidation(transcript,canonicalAnswer),needle=normalizeSpokenValidation(fragment,canonicalAnswer);
  return needle.length>0&&haystack.some((_,i)=>needle.every((word,j)=>haystack[i+j]===word));
}
export function speechEquivalent(actual,approved) {
  return JSON.stringify(normalizeSpokenValidation(actual,approved))===JSON.stringify(normalizeSpokenValidation(approved,approved));
}
