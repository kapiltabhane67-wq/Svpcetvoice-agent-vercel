import fs from 'node:fs/promises';


const textModel = () => process.env.GEMINI_TEXT_MODEL || 'gemini-2.5-flash';
const endpointFor = (model) => `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY || '')}`;

function candidateText(payload) {
  return payload?.candidates?.[0]?.content?.parts?.map((part) => part.text || '').join('').trim() || '';
}

async function generate(body) {
  if (!process.env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY is missing.');
  const response = await fetch(endpointFor(textModel()), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error?.message || `Gemini request failed (${response.status}).`);
  return candidateText(payload);
}

export async function extractApplicationDocuments(files) {
  if (!files?.length) return { extractedFields: {}, warnings: ['No documents were uploaded.'] };
  const parts = [{ text: 'Read these admissions documents. Return JSON only with keys: extractedFields (object containing only clearly visible applicant facts), documentTypes (array), warnings (array). Do not infer missing values.' }];
  for (const file of files) {
    const data = file.buffer || await fs.readFile(file.path);
    parts.push({ inlineData: { mimeType: file.mimetype, data: data.toString('base64') } });
  }
  const raw = await generate({ contents: [{ role: 'user', parts }], generationConfig: { responseMimeType: 'application/json', temperature: 0 } });
  try {
    const parsed = JSON.parse(raw);
    return {
      extractedFields: typeof parsed.extractedFields === 'object' && parsed.extractedFields ? parsed.extractedFields : {},
      documentTypes: Array.isArray(parsed.documentTypes) ? parsed.documentTypes : [],
      warnings: Array.isArray(parsed.warnings) ? parsed.warnings : []
    };
  } catch {
    return { extractedFields: {}, documentTypes: [], warnings: ['Documents were saved, but automatic extraction needs staff review.'] };
  }
}
