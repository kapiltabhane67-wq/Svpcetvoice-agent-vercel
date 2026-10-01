export async function structuredModel(instruction,data,{env=process.env,fetchImpl=fetch,signal}={}) {
 if(!env.GEMINI_API_KEY)throw new Error('Knowledge model is not configured.');
 const model=env.KNOWLEDGE_ANSWER_MODEL||'gemini-3.6-flash';
 const timeout=AbortSignal.timeout(10000);
 const response=await fetchImpl('https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(model)+':generateContent',{
  method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':env.GEMINI_API_KEY},
  signal:signal?AbortSignal.any([signal,timeout]):timeout,
  body:JSON.stringify({systemInstruction:{parts:[{text:instruction}]},contents:[{role:'user',parts:[{text:JSON.stringify(data)}]}],
   generationConfig:{temperature:0,responseMimeType:'application/json',maxOutputTokens:2400,
    ...(model.startsWith('gemini-3')?{thinkingConfig:{thinkingLevel:'minimal'}}:{})}})
 });
 if(!response.ok){const error=new Error('Knowledge model is temporarily unavailable.');
  error.code=response.status===429?'KNOWLEDGE_MODEL_RATE_LIMITED':'KNOWLEDGE_MODEL_UNAVAILABLE';throw error;}
 const json=await response.json();const text=json.candidates?.[0]?.content?.parts?.filter(p=>!p.thought).map(p=>p.text||'').join('');
 return JSON.parse(text||'{}');
}
