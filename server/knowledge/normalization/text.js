const FILLER_TOKENS = new Set([
  'a', 'an', 'the', 'please', 'pls', 'tell', 'me', 'about', 'ka', 'ki', 'ke',
  'kya', 'hai', 'hain', 'batao', 'bataiye', 'mujhe', 'course'
]);

export function normalizeText(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/हॉस्टल|होस्टल|वसतिगृह/g,' hostel ')
    .replace(/सुविधाएं|सुविधाएँ|सुविधा/g,' facilities ')
    .replace(/पुस्तकालय|लाइब्रेरी/g,' library ')
    .replace(/फीस|फ़ीस|शुल्क/g,' fees ')
    .replace(/दस्तावेज़|दस्तावेज/g,' documents ')
    .replace(/डिप्लोमा/g,' diploma ')
    .replace(/मेरा|मेरी|मेरे/g,' my ')
    .replace(/पात्रता|योग्यता/g,' eligibility ')
    .replace(/आईटी/g,' information technology ')
    .replace(/बी\s*वोक/g,' bvoc ')
    .replace(/बीसीए/g,' bca ').replace(/बीटेक/g,' btech ')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\+/g, ' plus ')
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function tokenize(value) {
  const normalized = normalizeText(value);
  return normalized ? normalized.split(' ') : [];
}

export function contentTokens(value) {
  return tokenize(value).filter((token) => !FILLER_TOKENS.has(token));
}

export function tokensMatchAt(tokens, phraseTokens, start) {
  if (start + phraseTokens.length > tokens.length) return false;
  for (let index = 0; index < phraseTokens.length; index += 1) {
    if (tokens[start + index] !== phraseTokens[index]) return false;
  }
  return true;
}

export function containsTokenPhrase(tokens, phraseTokens) {
  for (let start = 0; start <= tokens.length - phraseTokens.length; start += 1) {
    if (tokensMatchAt(tokens, phraseTokens, start)) return true;
  }
  return false;
}
