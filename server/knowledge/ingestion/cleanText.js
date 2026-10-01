import { WEAK_PAGE_MIN_CHARACTERS, WEAK_PAGE_MIN_WORDS } from './config.js';

export function cleanText(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/\u0000/g, '')
    .replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function cleanLines(lines) {
  const output = [];
  let previous = null;
  for (const rawLine of lines) {
    const line = cleanText(rawLine).replace(/\n/g, ' ').trim();
    if (!line || line === previous) continue;
    output.push(line);
    previous = line;
  }
  return output;
}

export function textStatistics(text, {
  minimumCharacters = WEAK_PAGE_MIN_CHARACTERS,
  minimumWords = WEAK_PAGE_MIN_WORDS
} = {}) {
  const normalized = cleanText(text);
  const characters = normalized.length;
  const words = normalized ? normalized.split(/\s+/).filter(Boolean) : [];
  const alphanumeric = [...normalized].filter((character) => /[\p{L}\p{N}]/u.test(character)).length;
  const replacementCharacters = [...normalized].filter((character) => character === '�').length;
  const uniqueWords = new Set(words.map((word) => word.toLowerCase())).size;
  const alphanumericRatio = characters ? alphanumeric / characters : 0;
  const replacementRatio = characters ? replacementCharacters / characters : 0;
  const lexicalDiversity = words.length ? Math.min(1, uniqueWords / Math.min(words.length, 100)) : 0;
  const lengthScore = Math.min(1, characters / 500);
  const wordScore = Math.min(1, words.length / 80);
  const score = Math.max(0, Math.min(1,
    lengthScore * 0.3
    + wordScore * 0.25
    + alphanumericRatio * 0.25
    + lexicalDiversity * 0.2
    - replacementRatio * 2
  ));
  return {
    characters,
    words: words.length,
    wordCount: words.length,
    alphanumericRatio,
    replacementRatio,
    lexicalDiversity,
    qualityScore: Number(score.toFixed(4)),
    weak: characters < minimumCharacters
      || words.length < minimumWords
      || alphanumericRatio < 0.45
      || replacementRatio > 0.02
  };
}

function marginCandidates(page) {
  const lines = cleanLines(page.normalizedText.split('\n'));
  return [...lines.slice(0, 2), ...lines.slice(-2)];
}

export function removeRepeatedPageBoilerplate(pages) {
  if (pages.length < 3) return pages;
  const counts = new Map();
  for (const page of pages) {
    for (const line of new Set(marginCandidates(page))) {
      if (line.length > 180) continue;
      counts.set(line, (counts.get(line) || 0) + 1);
    }
  }
  const minimumOccurrences = Math.max(3, Math.ceil(pages.length * 0.6));
  const boilerplate = new Set(
    [...counts].filter(([, count]) => count >= minimumOccurrences).map(([line]) => line)
  );
  if (!boilerplate.size) return pages;
  return pages.map((page) => {
    if (page.extractionStatus === 'blank') return page;
    const normalizedText = cleanLines(page.normalizedText.split('\n'))
      .filter((line) => !boilerplate.has(line))
      .join('\n');
    const statistics = textStatistics(normalizedText);
    return {
      ...page,
      normalizedText,
      normalizedCharacterCount: statistics.characters,
      wordCount: statistics.words,
      qualityScore: statistics.qualityScore,
      isWeak: statistics.weak,
      extractionStatus: normalizedText ? (statistics.weak ? 'weak' : 'succeeded') : 'unreadable',
      boilerplateRemoved: [...boilerplate]
    };
  });
}

export function rowsToMarkdown(rows) {
  if (!rows.length) return '';
  const width = Math.max(...rows.map((row) => row.length));
  const normalized = rows.map((row) => (
    Array.from({ length: width }, (_, index) => cleanText(row[index] || '').replace(/\|/g, '\\|'))
  ));
  const header = normalized[0];
  return [
    `| ${header.join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...normalized.slice(1).map((row) => `| ${row.join(' | ')} |`)
  ].join('\n');
}
