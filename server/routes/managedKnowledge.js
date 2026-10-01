import express from 'express';
import multer from 'multer';
import {requireRoles,mutationGuard,currentUser} from '../auth/security.js';
import {managedKnowledge} from '../knowledge/managed/service.js';
import {extractPdf} from '../knowledge/ingestion/extractPdf.js';
import {createTesseractOcrEngine} from '../knowledge/ingestion/ocr.js';
import {getIngestionConfig} from '../knowledge/ingestion/config.js';
const summary=r=>({id:r.id,revision:r.revision,draft:r.draft,warnings:r.warnings||[],updatedAt:r.updatedAt,
 published:r.published?{version:r.published.version,title:r.published.title,publishedAt:r.published.publishedAt,academicYear:r.published.academicYear,expiresOn:r.published.expiresOn,passages:r.published.chunks.length}:null});
const revision=req=>{const value=req.body.revision;if(!Number.isInteger(value)||value<1)throw Object.assign(new Error('Reload the document before continuing.'),{status:400});return value;};
export function createManagedRouter({service=managedKnowledge,authorize=requireRoles('admin')}={}){
 const router=express.Router(),upload=multer({storage:multer.memoryStorage(),limits:{fileSize:process.env.VERCEL?3*1024*1024:20*1024*1024,files:1,fields:5}});
 const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);
 router.get('/sources/:id',wrap(async(req,res)=>{
  const r=await service.repository.get(req.params.id),p=r?.published;
  if(!p||p.expiresOn&&p.expiresOn<new Date().toISOString().slice(0,10))return res.status(404).json({error:'This source is not published.'});
  res.set('Cache-Control','no-store').json({title:p.title,text:p.text,academicYear:p.academicYear,version:p.version,publishedAt:p.publishedAt});
 }));
 router.use('/documents',authorize,mutationGuard);
 router.use('/preview',authorize,mutationGuard);
 router.use('/documents',express.json({limit:'400kb',strict:true}));
 router.get('/documents',wrap(async(_req,res)=>res.json({documents:(await service.repository.list()).map(summary)})));
 let extracting=false;
 router.post('/preview',upload.single('file'),wrap(async(req,res)=>{
  if(!req.file)return res.status(400).json({error:'Choose a PDF, TXT or Markdown file.'});
  if(extracting)return res.status(429).json({error:'Another document is being read. Please retry shortly.'});
  extracting=true;let ocr;
  try{
   let text,warnings=[];
   if(req.file.buffer.subarray(0,5).toString()==='%PDF-'){
    const config=getIngestionConfig();ocr=createTesseractOcrEngine({language:config.ocrLanguage,cachePath:config.ocrCachePath});
    const result=await extractPdf(req.file.buffer,{ocrEngine:ocr,ocrEnabled:config.ocrEnabled,maxPages:60});
    text=result.pages.map(p=>'[Page '+p.pageNumber+']\n'+p.normalizedText).join('\n\n');
    warnings=result.pages.filter(p=>!['succeeded','blank'].includes(p.extractionStatus)).map(p=>'Page '+p.pageNumber+': '+p.extractionStatus+'. Check and correct its text before publishing.');
    warnings.push('Check table rows, amounts, conditions and image text against your original PDF.');
   }else{
    if(!/\.(txt|md)$/i.test(req.file.originalname)||req.file.buffer.includes(0))return res.status(400).json({error:'Supported files: PDF, UTF-8 TXT and Markdown.'});
    text=req.file.buffer.toString('utf8');warnings=['Check that the text is complete and contains only public college information.'];
   }
   if(text.length>80000)return res.status(413).json({error:'Split this document into smaller parts (up to 80,000 characters per document).'});
   res.json({text,warnings,filename:req.file.originalname});
  }finally{extracting=false;if(ocr)await ocr.close();}
 }));
 router.post('/documents',wrap(async(req,res)=>res.status(201).json({document:summary(await service.saveDraft(req.body,{actor:(await currentUser(req))?.id||'admin'}))})));
 router.put('/documents/:id',wrap(async(req,res)=>res.json({document:summary(await service.saveDraft(req.body,{id:req.params.id,revision:revision(req),actor:(await currentUser(req))?.id||'admin'}))})));
 router.post('/documents/:id/publish',wrap(async(req,res)=>{
  if(req.body.reviewed!==true)return res.status(400).json({error:'Confirm that the text, values and public visibility have been reviewed.'});
  res.json({document:summary(await service.publish(req.params.id,revision(req),(await currentUser(req))?.id||'admin'))});
 }));
 router.post('/documents/:id/withdraw',wrap(async(req,res)=>res.json({document:summary(await service.withdraw(req.params.id,revision(req)))})));
 router.use((err,_req,res,_next)=>res.status(err.code==='LIMIT_FILE_SIZE'?413:err.status||400).json({error:err.code==='LIMIT_FILE_SIZE'?'File is too large. Maximum 20 MB locally or 3 MB on Vercel.':err.status?err.message:'Document processing failed. Check the file and try again; the published version is unchanged.'}));
 return router;
}
export default createManagedRouter();
