import { PROGRAMMES, BRANCHES, ADMISSION_ROUTES } from './lexicon.js';
import { tokenize, tokensMatchAt } from './text.js';

// Vocabulary is not eligibility policy. These labels describe the caller's
// background, never an assertion that it qualifies for a destination course.
export const QUALIFICATIONS = Object.freeze([
  ...PROGRAMMES,
  {canonical:'bsc',aliases:['bsc','b sc','bachelor of science']},
  {canonical:'diploma',aliases:['diploma in engineering and technology','diploma in engineering','engineering diploma','diploma']},
  {canonical:'dvoc',aliases:['dvoc','d voc','diploma of vocation']},
  {canonical:'hsc',aliases:['hsc','12th','class 12','higher secondary']}
]);
const aliases=QUALIFICATIONS.flatMap(q=>q.aliases.map(alias=>({canonical:q.canonical,tokens:tokenize(alias)})))
  .sort((a,b)=>b.tokens.length-a.tokens.length);
const backgroundBefore=/(?:after(?: completing(?: my)?| finishing(?: my)?| my| a| an)?|completed(?: my| a| an)?|finished(?: my)?|done(?: my)?|hold(?: a| an)?|have(?: a| an)?|graduated in|graduate in|qualification(?: is)?|with(?: a| an)? degree in|my|mera|meri|mere)$/;
const priorBranches=BRANCHES.flatMap(b=>b.aliases.map(tokenize)).sort((a,b)=>b.length-a.length);

export function separateEducationRoles(text,{correction=false,knownQualification=null}={}) {
  // Preserve uppercase IT as a named branch, but don't turn English pronouns
  // such as "is it available" into Information Technology.
  const entityText=String(text).replace(/\bit\b/g,(word,at,whole)=>{
    const before=whole.slice(0,at).toLowerCase();const after=whole.slice(at+2).toLowerCase();
    return /\b(?:is|does|can|will|explain|about|change)\s*$/.test(before)||/^\s+(?:is|has|costs|mean|to|available)\b/.test(after)?'pronoun':word;
  });
  const tokens=tokenize(entityText),masked=[...tokens],mentions=[];
  for(let i=0;i<tokens.length;i++) {
    const match=aliases.find(a=>tokensMatchAt(tokens,a.tokens,i));
    if(!match)continue;
    const end=i+match.tokens.length;
    const before=tokens.slice(Math.max(0,i-6),i).join(' ');
    const after=tokens.slice(end,end+4).join(' ');
    const anotherProgramme=PROGRAMMES.some(p=>p.canonical!==match.canonical&&p.aliases.some(alias=>{
      const phrase=tokenize(alias);return tokens.some((_token,start)=>tokensMatchAt(tokens,phrase,start));
    }));
    const separateTarget=anotherProgramme||[...BRANCHES,...ADMISSION_ROUTES].some(d=>d.programmes?.length&&!d.programmes.includes(match.canonical)&&d.aliases.some(alias=>{
      const phrase=tokenize(alias);return tokens.some((_token,start)=>tokensMatchAt(tokens,phrase,start));
    }));
    // The explicitly captured qualification already has a role. A paraphrase
    // need not repeat "completed" when it also names a distinct destination.
    // Keep real comparisons ambiguous instead of assigning their roles silently.
    const retainedRole=knownQualification===match.canonical&&separateTarget&&!/\b(or|versus|vs|compare|between)\b/i.test(text);
    const background=retainedRole||backgroundBefore.test(before)||/^(?:graduate|graduated|completed|qualification|background|degree holder|holder|kiya|ki hai|kiya hai)\b/.test(after)
      || anotherProgramme&&/^(?:applicant|candidate)\b/.test(after)
      || /^to\b/.test(after)&&aliases.some(a=>tokensMatchAt(tokens,a.tokens,end+1));
    if(background) {
      mentions.push(match.canonical);
      for(let j=i;j<end;j++)masked[j]='background';
      const branchStart=tokens[end]==='in'?end+1:end;
      const branch=priorBranches.find(b=>tokensMatchAt(tokens,b,branchStart));
      if(branch)for(let j=end;j<branchStart+branch.length;j++)masked[j]='background';
    }
    i=end-1;
  }
  const unique=[...new Set(mentions)];
  return {tokens:masked,qualification:unique.length===1?unique[0]:correction?unique.at(-1):null,
    ambiguity:unique.length>1&&!correction?{dimension:'qualification',candidates:unique,reason:'multiple_qualifications',alias:unique.join(' / ')}:null};
}
