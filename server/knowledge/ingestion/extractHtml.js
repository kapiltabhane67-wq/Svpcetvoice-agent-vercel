import * as cheerio from 'cheerio';
import { cleanLines, cleanText, rowsToMarkdown, textStatistics } from './cleanText.js';

const REMOVE_SELECTORS = [
  'script', 'style', 'noscript', 'svg', 'template', 'iframe',
  'nav', 'header', 'footer', '[role="navigation"]', '[aria-hidden="true"]',
  '.menu', '.navbar', '.navigation', '.breadcrumb', '.breadcrumbs', '.cookie',
  '.social', '.share', '.advertisement', '.popup', '.modal', '.skip-link'
].join(',');

function isWithinTable($, element) {
  return $(element).parents('table').length > 0;
}

function tableFromElement($, element, tableIndex) {
  const rows = [];
  $(element).find('tr').each((_rowIndex, row) => {
    const cells = [];
    $(row).children('th,td').each((_cellIndex, cell) => {
      cells.push(cleanText($(cell).text()));
    });
    if (cells.some(Boolean)) rows.push(cells);
  });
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
  const $ = cheerio.load(rawHtml);
  $(REMOVE_SELECTORS).remove();

  const root = $('main').first().length
    ? $('main').first()
    : ($('article').first().length ? $('article').first() : $('body'));
  const title = cleanText($('title').first().text() || root.find('h1').first().text()) || null;
  const headings = [];
  const tables = [];
  const blocks = [];
  const lines = [];
  let tableIndex = 0;

  root.find('h1,h2,h3,h4,h5,h6,p,li,dt,dd,blockquote,pre,table').each((_index, element) => {
    const tag = element.tagName?.toLowerCase();
    if (tag !== 'table' && isWithinTable($, element)) return;
    if (tag === 'table') {
      tableIndex += 1;
      const table = tableFromElement($, element, tableIndex);
      if (table.rows.length) {
        tables.push(table);
        blocks.push({ type: 'table', text: table.markdown, extractionMethod: 'html_dom', tableIndex });
        lines.push(table.markdown);
      }
      return;
    }

    const text = cleanText($(element).text());
    if (!text) return;
    const isHeading = /^h[1-6]$/.test(tag);
    if (isHeading) {
      headings.push({ pageNumber: 1, level: Number(tag.slice(1)), text, position: { blockIndex: blocks.length } });
    }
    blocks.push({ type: isHeading ? 'heading' : tag, text, extractionMethod: 'html_dom' });
    lines.push(text);
  });

  if (!lines.length) lines.push(cleanText(root.text()));
  const normalizedText = cleanLines(lines).join('\n');
  const stats = textStatistics(normalizedText);
  const extractionStatus = normalizedText ? (stats.weak ? 'weak' : 'succeeded') : 'unreadable';
  const failedPages = extractionStatus === 'unreadable' ? 1 : 0;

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
      hasImages: $('img').length > 0,
      headings,
      tables,
      blocks,
      metadata: { finalUrl, language: $('html').attr('lang') || null }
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
    metadata: { finalUrl, language: $('html').attr('lang') || null }
  };
}
