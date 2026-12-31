import fs from 'node:fs/promises';
import dotenv from 'dotenv';
import {createCanvas} from '@napi-rs/canvas';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {getKnowledgeDatabase} from '../db/knowledge.js';
dotenv.config({path:'server/.env',quiet:true});
const file='C:/Users/Admin/Downloads/Kapil voice agent/knowledge-base/SVPCET_Knowledge_Base_2026-27_Verified.pdf';
const compact=s=>String(s).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}.%+\-]/gu,'');
const numbers=s=>(String(s).match(/[+-]?\d[\d,]*(?:\.\d+)?/g)||[]).map(v=>v.replaceAll(',',''));
const containsNumbers=(text,required)=>{const available=numbers(text);for(const n of required){const i=available.indexOf(n);if(i<0)return false;available.splice(i,1);}return true;};
const db=getKnowledgeDatabase();
const chunks=await db.query('SELECT chunk_id,source_id,section_label,normalized_text,chunk_text FROM knowledge.rag_chunks WHERE is_active AND public_retrieval AND embedding_status=$1 AND source_id=ANY($2::text[])',['ready',['svpcet-user-college-info-2026-27','svpcet-user-knowledge-base-2026-27-md','svpcet-user-knowledge-base-2026-27-pdf']]);
const corpus=chunks.map(c=>({...c,search:compact(c.normalized_text)}));
const pages=await db.query("SELECT page_number,normalized_text FROM knowledge.extracted_pages ep JOIN knowledge.extracted_documents ed USING(extracted_document_id) WHERE ep.source_id='svpcet-user-knowledge-base-2026-27-pdf' AND ed.is_active ORDER BY page_number");
const pdf=await getDocument({data:new Uint8Array(await fs.readFile(file)),useSystemFonts:true}).promise;
const report={file,method:'Every native PDF text item, including one-word cells and numbers, is mapped to a ready active chunk. Compact matching ignores punctuation and layout whitespace. This is a content-presence check, not a semantic relevance or spoken-answer guarantee.',pages:[],unmatched:[],links:[]};
for(let number=1;number<=pdf.numPages;number++){
 const page=await pdf.getPage(number),content=await page.getTextContent(),stored=compact(pages.find(p=>p.page_number===number)?.normalized_text||'');
 const items=content.items.filter(i=>typeof i.str==='string'&&compact(i.str));
 const result={page:number,items:items.length,stored:0,chunked:0,unmatched:[]};
 for(const item of items){
  const value=compact(item.str),match=corpus.find(c=>c.search.includes(value)&&containsNumbers(c.normalized_text,numbers(item.str)));
  if(stored.includes(value))result.stored++;
  if(match)result.chunked++;else result.unmatched.push({text:item.str,x:item.transform[4],y:item.transform[5]});
 }
 const annotations=await page.getAnnotations();
 for(const a of annotations)if(a.url)report.links.push({page:number,url:a.url,represented:corpus.some(c=>c.search.includes(compact(a.url)))});
 if(result.unmatched.length){
  const viewport=page.getViewport({scale:1.2}),canvas=createCanvas(Math.ceil(viewport.width),Math.ceil(viewport.height));
  await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise;
  await fs.writeFile(`artifacts/pdf-coverage-page-${number}.png`,canvas.toBuffer('image/png'));
  report.unmatched.push(...result.unmatched.map(i=>({page:number,...i})));
 }
 report.pages.push(result);console.log(JSON.stringify(result));
}
await pdf.destroy();
report.totalItems=report.pages.reduce((sum,p)=>sum+p.items,0);report.chunkedItems=report.pages.reduce((sum,p)=>sum+p.chunked,0);
await fs.writeFile('artifacts/pdf-text-item-coverage.json',JSON.stringify(report,null,2));
console.log(JSON.stringify({totalItems:report.totalItems,chunkedItems:report.chunkedItems,unmatched:report.unmatched,unmatchedLinks:report.links.filter(l=>!l.represented)},null,2));
