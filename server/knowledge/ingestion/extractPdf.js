import { createCanvas } from '@napi-rs/canvas';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  cleanText,
  removeRepeatedPageBoilerplate,
  rowsToMarkdown,
  textStatistics
} from './cleanText.js';

const IMAGE_OPERATIONS = new Set([
  OPS.paintImageXObject,
  OPS.paintInlineImageXObject,
  OPS.paintImageMaskXObject,
  OPS.paintSolidColorImageMask,
  OPS.paintImageXObjectRepeat,
  OPS.paintImageMaskXObjectRepeat
].filter(Number.isFinite));

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function positionItems(items) {
  const positioned = items
    .filter((item) => typeof item.str === 'string' && item.str.trim())
    .map((item) => ({
      text: item.str.trim(),
      x: Number(item.transform?.[4] || 0),
      y: Number(item.transform?.[5] || 0),
      width: Number(item.width || 0),
      height: Math.abs(Number(item.height || item.transform?.[3] || 0)),
      fontName: item.fontName || null
    }));

  const lines = [];
  for (const item of positioned.sort((left, right) => right.y - left.y || left.x - right.x)) {
    const tolerance = Math.max(2, Math.min(6, item.height * 0.45));
    let line = lines.find((candidate) => Math.abs(candidate.y - item.y) <= tolerance);
    if (!line) {
      line = { y: item.y, items: [] };
      lines.push(line);
    }
    line.items.push(item);
  }

  return lines
    .sort((left, right) => right.y - left.y)
    .map((line) => {
      const sorted = line.items.sort((left, right) => left.x - right.x);
      const parts = [];
      let previousEnd = null;
      for (const item of sorted) {
        if (previousEnd !== null && item.x - previousEnd > Math.max(2, item.height * 0.22)) parts.push(' ');
        parts.push(item.text);
        previousEnd = item.x + item.width;
      }
      return {
        text: cleanText(parts.join('')),
        y: line.y,
        x: sorted[0]?.x || 0,
        maxX: Math.max(...sorted.map((item) => item.x + item.width), 0),
        medianHeight: median(sorted.map((item) => item.height).filter(Boolean)),
        items: sorted
      };
    })
    .filter(({ text }) => text);
}

function extractHeadings(lines, pageNumber) {
  const bodyHeight = median(lines.flatMap(({ items }) => items.map(({ height }) => height)).filter(Boolean));
  if (!bodyHeight) return [];
  return lines
    .filter(({ text, medianHeight }) => (
      text.length <= 180
      && medianHeight >= bodyHeight * 1.22
      && !/[.!?]$/.test(text)
    ))
    .map(({ text, y, medianHeight }) => ({
      pageNumber,
      level: medianHeight >= bodyHeight * 1.75 ? 1 : (medianHeight >= bodyHeight * 1.4 ? 2 : 3),
      text,
      position: { y }
    }));
}

function extractTableCandidates(lines, pageNumber) {
  const candidateRows = lines
    .map((line) => {
      const cells = [];
      for (const item of line.items) {
        const previous = cells.at(-1);
        if (!previous || item.x - previous.maxX > Math.max(18, item.height * 1.5)) {
          cells.push({ text: item.text, minX: item.x, maxX: item.x + item.width });
        } else {
          previous.text = cleanText(`${previous.text} ${item.text}`);
          previous.maxX = item.x + item.width;
        }
      }
      return { ...line, cells };
    })
    .filter(({ cells }) => cells.length >= 2);

  const groups = [];
  let current = [];
  for (const row of candidateRows) {
    const previous = current.at(-1);
    const typicalHeight = row.medianHeight || 10;
    if (previous && Math.abs(previous.y - row.y) > typicalHeight * 2.8) {
      if (current.length >= 2) groups.push(current);
      current = [];
    }
    current.push(row);
  }
  if (current.length >= 2) groups.push(current);

  return groups.map((rows, index) => {
    const structuredRows = rows.map(({ cells }) => cells.map(({ text }) => text));
    return {
      pageNumber,
      tableIndex: index + 1,
      extractionMethod: 'native_layout',
      rows: structuredRows,
      markdown: rowsToMarkdown(structuredRows),
      bbox: {
        x: Math.min(...rows.map(({ x }) => x)),
        yTop: Math.max(...rows.map(({ y }) => y)),
        xRight: Math.max(...rows.map(({ maxX }) => maxX)),
        yBottom: Math.min(...rows.map(({ y }) => y))
      },
      confidence: 0.65
    };
  });
}

async function pageHasImages(page) {
  try {
    const operators = await page.getOperatorList();
    return operators.fnArray.some((operation) => IMAGE_OPERATIONS.has(operation));
  } catch (_error) {
    return false;
  }
}

async function renderForOcr(page, { ocrScale, maxRenderPixels }) {
  const base = page.getViewport({ scale: ocrScale });
  const pixels = base.width * base.height;
  const adjustedScale = pixels > maxRenderPixels
    ? ocrScale * Math.sqrt(maxRenderPixels / pixels)
    : ocrScale;
  const viewport = page.getViewport({ scale: adjustedScale });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  const context = canvas.getContext('2d');
  await page.render({ canvasContext: context, viewport }).promise;
  const pixelsData = context.getImageData(0, 0, canvas.width, canvas.height).data;
  let sampled = 0;
  let ink = 0;
  const stridePixels = 8;
  for (let offset = 0; offset < pixelsData.length; offset += 4 * stridePixels) {
    sampled += 1;
    if (pixelsData[offset] < 235 || pixelsData[offset + 1] < 235 || pixelsData[offset + 2] < 235) ink += 1;
  }
  return { image: canvas.toBuffer('image/png'), inkRatio: sampled ? ink / sampled : 0 };
}

function makeBlocks(lines, method) {
  return lines.map(({ text, x, y, maxX }) => ({
    type: 'line',
    text,
    extractionMethod: method,
    bbox: { x, y, xRight: maxX }
  }));
}

export async function extractPdf(buffer, {
  ocrEngine,
  ocrEnabled = true,
  weakPageMinimumCharacters = 80,
  weakPageMinimumWords = 15,
  ocrScale = 2,
  maxRenderPixels = 14_000_000,
  blankPageMaxInkRatio = 0.0015,
  reviewedBlankPageNumbers = [],
  maxPages = 100
} = {}) {
  const loadingTask = getDocument({ data: new Uint8Array(buffer), useSystemFonts: true });
  const document = await loadingTask.promise;
  if(document.numPages>maxPages){await document.destroy();throw new Error(`Split this PDF into documents of at most ${maxPages} pages.`);}
  const pages = [];

  try {
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      try {
        const page = await document.getPage(pageNumber);
        const content = await page.getTextContent();
        const lines = positionItems(content.items);
        const nativeText = cleanText(lines.map(({ text }) => text).join('\n'));
        const nativeStats = textStatistics(nativeText, {
          minimumCharacters: weakPageMinimumCharacters,
          minimumWords: weakPageMinimumWords
        });
        const hasImages = await pageHasImages(page);
        let normalizedText = nativeText;
        let ocrText = '';
        let ocrConfidence = null;
        let extractionMethod = 'native';
        let inkRatio = null;

        if (nativeStats.weak || hasImages) {
          const rendered = await renderForOcr(page, { ocrScale, maxRenderPixels });
          inkRatio = rendered.inkRatio;
          if(inkRatio>blankPageMaxInkRatio && ocrEnabled && ocrEngine && (hasImages || !nativeText)) {
          const ocr = await ocrEngine.recognizeImage(rendered.image);
          ocrText = cleanText(ocr.text);
          ocrConfidence = Number.isFinite(ocr.confidence) ? ocr.confidence : null;
          const ocrStats = textStatistics(ocrText, {
            minimumCharacters: weakPageMinimumCharacters,
            minimumWords: weakPageMinimumWords
          });
          if (ocrText && (hasImages || ocrStats.qualityScore > nativeStats.qualityScore || !nativeText)) {
            normalizedText = nativeText ? [...new Set((nativeText+'\n'+ocrText).split('\n').map(line=>line.trim()).filter(Boolean))].join('\n') : ocrText;
            extractionMethod = nativeText ? 'mixed' : 'ocr';
          }
          }
        }

        let finalStats = textStatistics(normalizedText, {
          minimumCharacters: weakPageMinimumCharacters,
          minimumWords: weakPageMinimumWords
        });
        // A rendered empty page is safe to skip without a document-specific hash exception.
        const visuallyBlank = !nativeText && finalStats.weak && inkRatio !== null && inkRatio <= blankPageMaxInkRatio;
        // Concise native notices are valid evidence; OCR still needs normal quality checks.
        if(extractionMethod==='native' && nativeText.length>=12 && finalStats.wordCount>=3 && finalStats.alphanumericRatio>=0.45 && finalStats.replacementRatio===0)finalStats={...finalStats,weak:false};
        if (visuallyBlank) {
          normalizedText = '';
          finalStats = textStatistics('', {
            minimumCharacters: weakPageMinimumCharacters,
            minimumWords: weakPageMinimumWords
          });
          extractionMethod = 'none';
        }
        const status = visuallyBlank ? 'blank'
          : (normalizedText ? (finalStats.weak ? 'weak' : 'succeeded') : 'unreadable');
        const headings = extractHeadings(lines, pageNumber);
        const tables = extractTableCandidates(lines, pageNumber);

        pages.push({
          pageNumber,
          nativeText,
          ocrText,
          normalizedText,
          extractionMethod,
          extractionStatus: status,
          nativeCharacterCount: nativeText.length,
          ocrCharacterCount: ocrText.length,
          normalizedCharacterCount: normalizedText.length,
          wordCount: finalStats.wordCount,
          qualityScore: finalStats.qualityScore,
          ocrConfidence,
          isWeak: finalStats.weak,
          hasImages,
          headings,
          tables,
          blocks: extractionMethod === 'native' ? makeBlocks(lines, 'native') : [{
            type: 'ocr_text',
            text: normalizedText,
            extractionMethod,
            bbox: null
          }],
          metadata: { source: 'pdfjs', nativeItemCount: content.items.length, inkRatio, visuallyBlank,
            blankPageReview: visuallyBlank ? 'rendered-blank-page' : null }
        });
      } catch (error) {
        pages.push({
          pageNumber,
          nativeText: '',
          ocrText: '',
          normalizedText: '',
          extractionMethod: 'none',
          extractionStatus: 'failed',
          nativeCharacterCount: 0,
          ocrCharacterCount: 0,
          normalizedCharacterCount: 0,
          wordCount: 0,
          qualityScore: 0,
          ocrConfidence: null,
          isWeak: true,
          hasImages: false,
          headings: [],
          tables: [],
          blocks: [],
          metadata: {},
          failure: { code: 'pdf_page_extraction_failed', message: error.message }
        });
      }
    }

    const cleanedPages = removeRepeatedPageBoilerplate(pages);
    const failedPages = cleanedPages.filter(({ extractionStatus }) => extractionStatus === 'failed').length;
    const unreadablePages = cleanedPages.filter(({ extractionStatus }) => extractionStatus === 'unreadable').length;
    const weakPages = cleanedPages.filter(({ extractionStatus }) => extractionStatus === 'weak').length;
    const blankPages = cleanedPages.filter(({ extractionStatus }) => extractionStatus === 'blank').length;
    const ocrPages = cleanedPages.filter(({ extractionMethod, normalizedText }) => (
      ['ocr', 'mixed'].includes(extractionMethod) && normalizedText.length > 0
    )).length;
    const nativePages = cleanedPages.filter(({ nativeText }) => nativeText.length > 0).length;
    const extractedPages = cleanedPages.filter(({ normalizedText }) => normalizedText.length > 0).length;

    return {
      sourceKind: 'pdf',
      title: null,
      status: failedPages + unreadablePages + weakPages === 0 ? 'succeeded' : 'partially_succeeded',
      pages: cleanedPages,
      statistics: {
        totalPages: document.numPages,
        extractedPages,
        nativePages,
        ocrPages,
        failedPages: failedPages + unreadablePages,
        weakPages,
        blankPages,
        totalCharacters: cleanedPages.reduce((sum, page) => sum + page.normalizedText.length, 0)
      },
      metadata: { pdfVersion: document.pdfInfo?.PDFFormatVersion || null }
    };
  } finally {
    await document.destroy();
  }
}
