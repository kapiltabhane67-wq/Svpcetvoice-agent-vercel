import { parseDocument } from 'htmlparser2';
import { cleanLines, cleanText, rowsToMarkdown, textStatistics } from './cleanText.js';

const REMOVE_TAGS = new Set([
  'script', 'style', 'noscript', 'svg', 'template', 'iframe',
  'nav', 'header', 'footer'
]);
const REMOVE_CLASSES = new Set([
  'menu', 'navbar', 'navigation', 'breadcrumb', 'breadcrumbs', 'cookie',
  'social', 'share', 'advertisement', 'popup', 'modal', 'skip-link'
]);
const BLOCK_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'li', 'dt', 'dd', 'blockquote', 'pre', 'table']);

function childrenOf(node) {
  return Array.isArray(node?.children) ? node.children : [];
}

function descendants(node, predicate = () => true) {
  const result = [];
  const stack = [...childrenOf(node)].reverse();
  while (stack.length) {
    const current = stack.pop();
    if (current.type !== 'tag' && current.type !== 'script' && current.type !== 'style') continue;
    if (predicate(current)) result.push(current);
    const children = childrenOf(current);
    for (let index = children.length - 1; index >= 0; index -= 1) stack.push(children[index]);
  }
  return result;
}

function elementText(node) {
  const parts = [];
  const stack = [node];
  while (stack.length) {
    const current = stack.pop();
    if (current.type === 'text') {
      parts.push(current.data);
      continue;
    }
    const children = childrenOf(current);
    for (let index = children.length - 1; index >= 0; index -= 1) stack.push(children[index]);
  }
  return cleanText(parts.join(''));
}

function isRemoved(node) {
  const tag = node.name?.toLowerCase();
  if (REMOVE_TAGS.has(tag)) return true;
  const attributes = node.attribs || {};
  if (attributes.role?.toLowerCase() === 'navigation' || attributes['aria-hidden']?.toLowerCase() === 'true') return true;
  return (attributes.class || '').split(/\s+/).some((className) => REMOVE_CLASSES.has(className.toLowerCase()));
}

function visibleDescendants(node, predicate = () => true) {
  const result = [];
  const stack = [...childrenOf(node)].reverse();
  while (stack.length) {
    const current = stack.pop();
    if (current.type !== 'tag') continue;
    if (isRemoved(current)) continue;
    if (predicate(current)) result.push(current);
    const children = childrenOf(current);
    for (let index = children.length - 1; index >= 0; index -= 1) stack.push(children[index]);
  }
  return result;
}

function withinTable(element) {
  for (let parent = element.parent; parent; parent = parent.parent) {
    if (parent.name?.toLowerCase() === 'table') return true;
  }
  return false;
}

function tableFromElement(element, tableIndex) {
  const rows = [];
  for (const row of visibleDescendants(element, (node) => node.name?.toLowerCase() === 'tr')) {
    const cells = childrenOf(row)
      .filter((node) => node.type === 'tag' && ['th', 'td'].includes(node.name?.toLowerCase()))
      .map(elementText);
    if (cells.some(Boolean)) rows.push(cells);
  }
  return {
    pageNumber: 1,
    tableIndex,
    extractionMethod: 'html_dom',
    rows,
    markdown: rowsToMarkdown(rows),
    bbox: null,
    confidence: rows.length ? 0.95 : 0
  };
}

export function extractHtml(buffer, { finalUrl = null } = {}) {
  const rawHtml = Buffer.isBuffer(buffer) ? buffer.toString('utf8') : String(buffer);
  const document = parseDocument(rawHtml, { decodeEntities: true });
  const all = descendants(document);
  const titleNode = all.find((node) => node.name?.toLowerCase() === 'title');
  const root = all.find((node) => node.name?.toLowerCase() === 'main')
    || all.find((node) => node.name?.toLowerCase() === 'article')
    || all.find((node) => node.name?.toLowerCase() === 'body')
    || document;
  const title = cleanText(elementText(titleNode || visibleDescendants(root, (node) => node.name?.toLowerCase() === 'h1')[0]) || '') || null;
  const headings = [];
  const tables = [];
  const blocks = [];
  const lines = [];
  let tableIndex = 0;

  for (const element of visibleDescendants(root, (node) => BLOCK_TAGS.has(node.name?.toLowerCase()))) {
    const tag = element.name.toLowerCase();
    if (tag !== 'table' && withinTable(element)) continue;
    if (tag === 'table') {
      tableIndex += 1;
      const table = tableFromElement(element, tableIndex);
      if (table.rows.length) {
        tables.push(table);
        blocks.push({ type: 'table', text: table.markdown, extractionMethod: 'html_dom', tableIndex });
        lines.push(table.markdown);
      }
      continue;
    }

    const text = elementText(element);
    if (!text) continue;
    const isHeading = /^h[1-6]$/.test(tag);
    if (isHeading) headings.push({ pageNumber: 1, level: Number(tag.slice(1)), text, position: { blockIndex: blocks.length } });
    blocks.push({ type: isHeading ? 'heading' : tag, text, extractionMethod: 'html_dom' });
    lines.push(text);
  }

  if (!lines.length) lines.push(elementText(root));
  const normalizedText = cleanLines(lines).join('\n');
  const stats = textStatistics(normalizedText);
  const extractionStatus = normalizedText ? (stats.weak ? 'weak' : 'succeeded') : 'unreadable';
  const failedPages = extractionStatus === 'unreadable' ? 1 : 0;
  const htmlNode = all.find((node) => node.name?.toLowerCase() === 'html');
  const imageCount = all.filter((node) => node.name?.toLowerCase() === 'img').length;
  const language = htmlNode?.attribs?.lang || null;

  return {
    sourceKind: 'html',
    title,
    status: extractionStatus === 'succeeded' ? 'succeeded' : 'partially_succeeded',
    pages: [{
      pageNumber: 1,
      nativeText: normalizedText,
      ocrText: '',
      normalizedText,
      extractionMethod: 'html_dom',
      extractionStatus,
      nativeCharacterCount: normalizedText.length,
      ocrCharacterCount: 0,
      normalizedCharacterCount: normalizedText.length,
      wordCount: stats.wordCount,
      qualityScore: stats.qualityScore,
      ocrConfidence: null,
      isWeak: stats.weak,
      hasImages: imageCount > 0,
      headings,
      tables,
      blocks,
      metadata: { finalUrl, language }
    }],
    statistics: {
      totalPages: 1,
      extractedPages: normalizedText ? 1 : 0,
      nativePages: normalizedText ? 1 : 0,
      ocrPages: 0,
      failedPages,
      weakPages: extractionStatus === 'weak' ? 1 : 0,
      totalCharacters: normalizedText.length
    },
    metadata: { finalUrl, language }
  };
}
