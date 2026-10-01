// Open-ended factual questions and contextual replies require evidence. Only clearly
// casual turns are exempt; the caller never needs a particular college keyword.
export function needsKnowledgeReceipt(text,context={},pendingClarification=false) {
  const q=String(text||'').normalize('NFKC').trim().replace(/[।.!?]+$/u,'').trim()
    .replace(/^(?:actually[, ]*)?(?:forget that|leave that|never mind|new topic|change (?:the )?topic)[.!?,;:\s]+/i,'').trim();
  if(!q)return false;
  // These complete utterances change delivery only. Do not exempt a mixed
  // instruction such as "Speak Hindi and tell me the fees".
  const language='(?:Hindi|English|Hinglish|Marathi|हिंदी|हिन्दी|अंग्रेजी|मराठी)';
  if(new RegExp('^(?:please\\s+)?(?:can you\\s+|could you\\s+)?(?:speak|talk|reply|answer|respond|continue|switch)(?:\\s+(?:to|in))?\\s+'+language+'(?:\\s+please)?$','i').test(q)
    ||new RegExp('^'+language+'(?:\\s+(?:mein|me|में))?(?:\\s+(?:bolo|boliye|batao|bol|बोलो|बोलिए|बताओ))?(?:\\s+please)?$','i').test(q))return false;
  if(!pendingClarification&&/^(?:what (?:is|does)|explain|define) (?:an? |the )?(?:engineering degree|bachelor(?:'s)? degree|master(?:'s)? degree|diploma|semester|credit system)(?: mean)?(?: in general)?$/i.test(q))return false;
  if(/(?:normal baat|normal conversation|just (?:talk|chat)|bas.*baat)/i.test(q)
      && /(?:college.*(?:nahi|not)|no college|college.*don.?t|college information nahi)/i.test(q))return false;
  if(/^(?:hi|hello|hey|namaste|नमस्ते|thanks|thank you|धन्यवाद|bye|goodbye|how are you|who are you|what is your name|थोड़ा धीरे बोलो|speak (?:slowly|slower))$/i.test(q))return false;
  if(/^(?:hey,? talk to me|(?:actually )?just talk to me|i feel confused,? help me choose|i like coding but maths is hard)$/i.test(q))return false;
  if(/^(?:hey[!,.]? i want to talk to you[.!]? more|(?:actually )?just talk with me|haan,? mujhse baat karo)$/i.test(q))return false;
  const collegeTopic=/\b(?:college|svpcet|admission|fee|eligible|eligibility|hostel|course|branch|scholarship|btech|bca|mba|mca)\b/i.test(q);
  if(!collegeTopic&&/^i (?:am confused|feel confused|like|enjoy|prefer)\b/i.test(q))return false;
  if(!context.lastIntent&&/^can you explain that more simply$/i.test(q))return false;
  if(!context.lastIntent&&!pendingClarification&&/^(?:yes|no|okay|ok|हां|हाँ|जी|haan|han)$/i.test(q))return false;
  return true;
}
