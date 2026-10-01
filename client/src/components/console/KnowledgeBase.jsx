import {useEffect,useState} from 'react';
import {PageHeading} from './CallHistory.jsx';
import VerifiedKnowledge from '../site/VerifiedKnowledge.jsx';
import {api,apiUrl} from '../../lib.js';
import './KnowledgeBase.css';

const empty=()=>({title:'',text:'',academicYear:'2026-27',scope:'',sourceUrl:'',expiresOn:''});
const mutation=(method,body)=>({method,headers:{'Content-Type':'application/json','X-Requested-With':'SVPCET'},body:JSON.stringify(body)});
export default function KnowledgeBase({user}){
 const [input,setInput]=useState('What programmes are available?'),[question,setQuestion]=useState(input);
 const [documents,setDocuments]=useState([]),[selected,setSelected]=useState(null),[draft,setDraft]=useState(empty),
  [warnings,setWarnings]=useState([]),[busy,setBusy]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState(''),
  [reviewed,setReviewed]=useState(false),[dirty,setDirty]=useState(false);
 const admin=user?.role==='admin';
 const refresh=async()=>{const result=await api('/api/knowledge/documents');setDocuments(result.documents);};
 useEffect(()=>{if(admin)refresh().catch(e=>setError(e.message));},[admin]);
 const open=record=>{setSelected(record);setDraft(record?.draft||empty());setWarnings(record?.warnings||[]);setReviewed(false);setDirty(false);setError('');setNotice('');};
 const change=(field,value)=>{setDraft(d=>({...d,[field]:value}));setDirty(true);setReviewed(false);};
 async function run(label,action){setBusy(label);setError('');setNotice('');try{await action();}catch(e){setError(e.message);}finally{setBusy('');}}
 async function preview(file){if(!file)return;await run('Reading document…',async()=>{
  const body=new FormData();body.append('file',file);
  const res=await fetch(apiUrl('/api/knowledge/preview'),{method:'POST',credentials:'include',headers:{'X-Requested-With':'SVPCET'},body});
  const data=await res.json();if(!res.ok)throw Error(data.error||'Could not read the document.');
  setDraft(d=>({...d,title:d.title||file.name.replace(/\.[^.]+$/,''),text:data.text}));setWarnings(data.warnings);setDirty(true);setReviewed(false);
  setNotice('Text extracted. Compare it with your original document, correct it, then save the draft.');
 });}
 async function save(){await run('Saving draft…',async()=>{
  const result=await api('/api/knowledge/documents'+(selected?'/'+selected.id:''),mutation(selected?'PUT':'POST',{...draft,warnings,revision:selected?.revision}));
  setSelected(result.document);setDirty(false);setReviewed(false);await refresh();setNotice('Draft saved. It is not used by the agent until you approve and publish it.');
 });}
 async function publish(){await run('Creating search index and publishing…',async()=>{
  const result=await api('/api/knowledge/documents/'+selected.id+'/publish',mutation('POST',{revision:selected.revision,reviewed}));
  setSelected(result.document);setReviewed(false);await refresh();setQuestion('');setNotice('Published. The agent can now search this reviewed information. Test a question below before your demonstration.');
 });}
 return <div className="console-page knowledge-manager">
  <PageHeading eyebrow="Agent" title="Knowledge base" description="Add approved college information, review it, publish it, and test the answers."/>
  {admin&&<section className="console-card">
   <h2>College documents and information</h2>
   <p>Upload a PDF, TXT or Markdown file, or paste information. Only the reviewed published version is available to callers. Updating a draft keeps its previous published version active.</p>
   <button type="button" disabled={!!busy} onClick={()=>open(null)}>New document</button>
   <label style={{display:'block',marginTop:16}}>Existing documents
    <select style={{display:'block',width:'100%'}} disabled={!!busy} value={selected?.id||''} onChange={e=>open(documents.find(d=>d.id===e.target.value)||null)}>
     <option value="">New document</option>{documents.map(d=><option key={d.id} value={d.id}>{d.draft.title} — {d.published?'Published':'Draft'}</option>)}
    </select>
   </label>
   {selected?.published&&<p>Published {new Date(selected.published.publishedAt).toLocaleString()} · {selected.published.passages} searchable passages · {selected.published.academicYear}</p>}
   <fieldset disabled={!!busy} style={{border:0,padding:0,marginTop:20,display:'grid',gap:14}}>
    <label>Upload source file<input type="file" accept=".pdf,.txt,.md" onChange={e=>{preview(e.target.files[0]);e.target.value='';}}/></label>
    <small>PDF: up to 60 pages; 20 MB on the local server, 3 MB on Vercel. Scans can take longer. Split large documents by topic.</small>
    <label>Document title<input required maxLength={150} value={draft.title} onChange={e=>change('title',e.target.value)}/></label>
    <label>Academic year<input required placeholder="2026-27" value={draft.academicYear} onChange={e=>change('academicYear',e.target.value)}/></label>
    <label>Applies to<input placeholder="For example: B.Tech first year, Open category; or all students" maxLength={300} value={draft.scope} onChange={e=>change('scope',e.target.value)}/></label>
    <label>Official source link (optional)<input type="url" value={draft.sourceUrl} onChange={e=>change('sourceUrl',e.target.value)}/></label>
    <label>Valid through (optional)<input type="date" value={draft.expiresOn} onChange={e=>change('expiresOn',e.target.value)}/></label>
    <label>Review and edit the information<textarea style={{display:'block',width:'100%',minHeight:300,padding:12,font:'inherit',lineHeight:1.6}} value={draft.text} maxLength={80000} onChange={e=>change('text',e.target.value)} placeholder="Paste college information here, or upload a document above. Include headings, exact values and their applicable conditions."/></label>
    {warnings.length>0&&<div><strong>Review notes</strong><ul>{warnings.map((w,i)=><li key={i}>{w}</li>)}</ul></div>}
    <button type="button" onClick={save} disabled={!draft.title.trim()||!draft.text.trim()}>Save draft</button>
    <label style={{display:'flex',gap:10,alignItems:'flex-start'}}><input style={{width:'auto'}} type="checkbox" checked={reviewed} disabled={dirty||!selected} onChange={e=>setReviewed(e.target.checked)}/>I checked the text, amounts, conditions and year. This is approved public college information, suitable for callers. It contains no private student documents.</label>
    <button type="button" onClick={publish} disabled={!selected||dirty||!reviewed}>Approve and publish</button>
    {selected?.published&&<button type="button" onClick={()=>run('Withdrawing publication…',async()=>{
      const result=await api('/api/knowledge/documents/'+selected.id+'/withdraw',mutation('POST',{revision:selected.revision}));
      setSelected(result.document);await refresh();setNotice('Withdrawn. This document is no longer available to callers. Its draft is retained.');
    })}>Withdraw published version</button>}
   </fieldset>
  </section>}
  <div aria-live="polite">{busy&&<p>{busy}</p>}{notice&&<p role="status">{notice}</p>}{error&&<p role="alert" style={{color:'#b42318'}}>{error}</p>}</div>
  <section className="console-card"><h2>Test the agent’s knowledge</h2><p>Ask naturally. Check the answer and sources, then try follow-up questions in a voice call.</p>
   <form onSubmit={e=>{e.preventDefault();if(input.trim())setQuestion(input.trim());}}>
    <label>College question<input value={input} onChange={e=>setInput(e.target.value)} maxLength={1000}/></label><button type="submit">Check knowledge</button>
   </form>{question&&<VerifiedKnowledge key={question} question={question}/>}
  </section>
 </div>;
}
