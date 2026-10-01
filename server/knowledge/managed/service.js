import crypto from 'node:crypto';
import {documentRepository} from './repository.js';
import {generateGeminiEmbedding} from '../rag/embeddingClient.js';
import {getKnowledgeConfig,isValidAcademicYear} from '../../config/knowledge.js';
import {instructionLike,isRestrictedQuestion,hasPersonalData} from '../service/validation.js';
import {normalizeKnowledgeQuery} from '../normalization/normalizeQuery.js';

const error=(message,status=400)=>Object.assign(new Error(message),{status});
const clean=s=>String(s||'').normalize('NFKC').trim();
export const tokens=s=>[...new Set(clean(s).toLowerCase().match(/[\p{L}\p{N}]+/gu)||[])];
// Markdown "## " sections are self-contained topics, so each becomes one passage;
// an oversized section is split further and every part keeps its heading.
function sections(body){
 const parts=body.split(/\n(?=## )/).map(s=>s.trim()).filter(Boolean);
 return parts.length>1?parts:[body];
}
export function chunksFor(text){
 const chunks=[];let page=1;
 for(const pageText of clean(text).split(/(?=\[Page \d+\])/)){
  page=Number(pageText.match(/^\[Page (\d+)\]/)?.[1]||page);
  for(const section of sections(pageText.replace(/^\[Page \d+\]\s*/,''))){
   // A heading with no body (such as the document title) carries nothing to retrieve.
   if(/^#[^\n]*$/.test(section))continue;
   const heading=section.startsWith('## ')?section.split('\n')[0]+'\n':'';
   for(let at=0;at<section.length;){
    let end=Math.min(section.length,at+1800);
    if(end<section.length){const stop=section.lastIndexOf('\n',end);if(stop>at+900)end=stop;}
    const part=section.slice(at,end).trim();
    if(part)chunks.push({id:'passage-'+chunks.length,page,text:at&&heading?heading+part:part});
    if(end===section.length)break;at=Math.max(at+1,end-250);
   }
  }
 }
 if(chunks.length>60)throw error('Please split this information into smaller documents (maximum 60 passages).');
 return chunks;
}
export function validateDraft(input){
 const title=clean(input.title),text=clean(input.text),year=clean(input.academicYear);
 if(!title||title.length>150)throw error('Enter a title of 1–150 characters.');
 if(text.length<10||text.length>80000)throw error('Reviewed information must contain 10–80,000 characters.');
 if(instructionLike(text))throw error('Remove instructions to the AI. This field must contain college information only.');
 if(!isValidAcademicYear(year))throw error('Enter the applicable academic year, for example 2026-27.');
 let url=clean(input.sourceUrl);
 if(url){try{const u=new URL(url);if(!['https:','http:'].includes(u.protocol))throw Error();}catch{throw error('Source link must be an HTTP or HTTPS URL.');}}
 const expiresOn=clean(input.expiresOn);
 if(expiresOn&&(!/^\d{4}-\d{2}-\d{2}$/.test(expiresOn)||!Number.isFinite(Date.parse(expiresOn))))throw error('Enter a valid expiry date.');
 return {title,text,academicYear:year,sourceUrl:url,expiresOn,scope:clean(input.scope).slice(0,300)};
}
export function cosine(a,b){if(a.length!==b.length)return 0;let dot=0,aa=0,bb=0;for(let i=0;i<a.length;i++){dot+=a[i]*b[i];aa+=a[i]*a[i];bb+=b[i]*b[i];}return dot/Math.sqrt(aa*bb||1);}
// Relevance is cosine similarity plus a small exact-word bonus. Measured on the
// published knowledge base: on-topic questions score >= 0.9, off-topic <= 0.78.
export const MIN_RELEVANCE=0.82;
const MAX_PASSAGES=4,PASSAGE_WINDOW=0.07;
const SESSION_KNOWLEDGE_MAX_CHARS=120000;
export function createManagedKnowledge({repository=documentRepository,embed=generateGeminiEmbedding,env=process.env}={}) {
 const config=()=>getKnowledgeConfig({env});
 return {
  repository,
  async saveDraft(input,{id,revision,actor='admin'}={}){
   const draft=validateDraft(input);const previous=id?await repository.get(id):null;
   if(id&&!previous)throw error('Document not found.',404);
   if(previous&&previous.revision!==revision)throw error('Document changed. Reload it.',409);
   return repository.save({...previous,id:id||crypto.randomUUID(),draft,updatedAt:new Date().toISOString(),updatedBy:actor,
    createdAt:previous?.createdAt||new Date().toISOString(),warnings:input.warnings||previous?.warnings||[]},previous?.revision??null);
  },
  async publish(id,revision,actor){
   const record=await repository.get(id);if(!record)throw error('Document not found.',404);
   if(record.revision!==revision)throw error('Document changed. Reload it.',409);
   const draft=validateDraft(record.draft);
   if(draft.expiresOn&&draft.expiresOn<new Date().toISOString().slice(0,10))throw error('This information has already expired.');
   const cfg=config(),chunks=chunksFor(draft.text);
   // Prepare every embedding before committing the new publication. Last good version remains active.
   for(let i=0;i<chunks.length;i+=4)await Promise.all(chunks.slice(i,i+4).map(async c=>{
    c.vector=(await embed({text:draft.title+'\n'+draft.scope+'\n'+c.text,model:cfg.embeddingModel,dimension:cfg.embeddingDimension,
     apiKey:env.GEMINI_API_KEY,maxAttempts:2,timeoutMs:10000,task:'document'})).values;
   }));
   const published={...draft,chunks,model:cfg.embeddingModel,dimension:cfg.embeddingDimension,
    version:crypto.randomUUID(),publishedAt:new Date().toISOString(),approvedBy:actor};
   return repository.save({...record,published,updatedAt:published.publishedAt},revision);
  },
  // Current published documents, loaded into each voice session so every answer
  // has verified facts in context even when the live model skips a lookup.
  async sessionKnowledge({maxChars=SESSION_KNOWLEDGE_MAX_CHARS}={}){
   const cfg=config(),today=new Date().toISOString().slice(0,10);
   const docs=(await repository.list()).filter(r=>r.published?.academicYear===cfg.activeAcademicYear&&(!r.published.expiresOn||r.published.expiresOn>=today));
   const parts=[];let size=0;
   for(const d of docs){
    const part=`## Source: ${d.published.title} (academic year ${d.published.academicYear})\n\n${d.published.text}`;
    if(size+part.length>maxChars){console.warn(`[knowledge] "${d.published.title}" is not loaded into voice sessions (session knowledge limit ${maxChars} characters); it remains available through lookup.`);continue;}
    parts.push(part);size+=part.length;
   }
   return parts.join('\n\n');
  },
  async withdraw(id,revision){const r=await repository.get(id);if(!r)throw error('Document not found.',404);return repository.save({...r,published:null,updatedAt:new Date().toISOString()},revision);},
  async query(question,context={}){
   if(isRestrictedQuestion(question)||hasPersonalData(question)||instructionLike(question))return null;
   const cfg=config(),today=new Date().toISOString().slice(0,10);
   const normalized=normalizeKnowledgeQuery({text:question,context,activeAcademicYear:cfg.activeAcademicYear});
   const year=normalized.updatedContext.academicYear||cfg.activeAcademicYear;
   const records=(await repository.list()).filter(r=>r.published?.academicYear===year&&(!r.published.expiresOn||r.published.expiresOn>=today));
   if(!records.length)return null;
   // The context reaches the query embedding so short follow-ups ("and for OBC?") still match their topic.
   const queryText=question+'\nKnown question context: '+JSON.stringify(normalized.updatedContext);
   const vector=(await embed({text:queryText,model:cfg.embeddingModel,dimension:cfg.embeddingDimension,apiKey:env.GEMINI_API_KEY,
    task:'query',maxAttempts:1,timeoutMs:6000})).values;
   const words=tokens(question);
   const ranked=records.filter(r=>r.published.model===cfg.embeddingModel).flatMap(r=>r.published.chunks.map(c=>{
    const exact=words.filter(w=>tokens(c.text+' '+r.published.title).includes(w)).length/Math.max(1,words.length);
    return {...c,id:r.id+':'+c.id,document:r,score:cosine(vector,c.vector)+exact*0.2};
   })).sort((a,b)=>b.score-a.score);
   if(!ranked.length||ranked[0].score<MIN_RELEVANCE)return null;
   const passages=ranked.slice(0,MAX_PASSAGES).filter(c=>c.score>=ranked[0].score-PASSAGE_WINDOW);
   const qualifying=normalized.updatedContext.lastIntent==='eligibility'&&normalized.updatedContext.qualification;
   return {status:'ok',updatedContext:normalized.updatedContext,requestId:crypto.randomUUID(),facts:[],missing:[],warnings:[],
    route:'managed_passages',knowledgeGeneration:records.map(r=>r.published.version).join(':'),managedSource:true,
    canonicalAnswer:(qualifying?'These are published reference criteria; they do not by themselves confirm your personal eligibility.\n\n':'')+passages.map(c=>c.text).join('\n\n'),
    evidence:passages.map(c=>({sourceId:c.document.id,sourceVersionId:c.document.published.version,chunkId:c.id,
     sourceTitle:c.document.published.title,sourceUrl:c.document.published.sourceUrl||'/api/knowledge/sources/'+c.document.id,
     academicYear:year,page:c.page,sourceTextUntrusted:true}))};
  }
 };
}
export const managedKnowledge=createManagedKnowledge();
