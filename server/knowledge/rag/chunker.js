import crypto from 'node:crypto';
import { tokenize, containsTokenPhrase } from '../normalization/text.js';
import { PROGRAMMES, BRANCHES, ADMISSION_ROUTES } from '../normalization/lexicon.js';

export const RAG_CHUNKING_PIPELINE_VERSION = 'stage7-heading-v3';
export const RAG_PREPROCESSING_VERSION = 'stage7-clean-v2';
export const MAX_CHUNK_CHARACTERS = 1800;
export const hashText = (text) => crypto.createHash('sha256').update(text).digest('hex');
const clean = (text) => String(text || '').normalize('NFKC').replace(/\r/g, '').replace(/[\t ]+/g, ' ').trim();
const TOPICS = {
  phd: ['phd', 'ph d', 'doctoral', 'research centre', 'research center', 'coursework', 'course work', 'seminar', 'thesis'],
  phd_pet: ['pet', 'entrance test', 'exam pattern', 'examination pattern'],
  admission_process: ['admission', 'admissions', 'cap', 'institute level'],
  scholarship: ['scholarship', 'scholarships', 'freeship', 'freeships', 'mahadbt'],
  hostel: ['hostel', 'hostels', 'mess', 'boarding', 'accommodation'],
  fees: ['fee', 'fees', 'tuition'], eligibility: ['eligibility', 'eligible', 'qualification'],
  intake: ['intake', 'sanctioned'], placements: ['placement', 'placements', 'career development', 'recruitment'],
  contacts: ['contact', 'contacts', 'phone', 'email']
};
const branchMap = { computer_science_data_science: 'data_science', computer_science_cyber_security: 'cyber_security' };
export function canonicalBranch(value) {
  return branchMap[value] || String(value || '').replace(/^(?:btech|mtech|phd)_/, '');
}
function matchingEntities(text, definitions, allowShort = false) {
  const tokens = tokenize(text);
  const matches = definitions.flatMap((definition) => definition.aliases
    .filter((alias) => allowShort || tokenize(alias).length > 1 || alias.length > 3)
    .filter((alias) => alias !== 'computer')
    .filter((alias) => containsTokenPhrase(tokens, tokenize(alias)))
    .map((alias) => ({ canonical: definition.canonical, alias })));
  return [...new Set(matches.filter((match) => !matches.some((other) =>
    other.alias.length > match.alias.length && containsTokenPhrase(tokenize(other.alias), tokenize(match.alias))))
    .map((match) => match.canonical))];
}
export function metadataFor(text, source, headingHierarchy = []) {
  const context = `${source.title || ''}\n${text}`;
  const tokens = tokenize(context);
  const headingProgrammes=[...headingHierarchy].reverse().map(h=>matchingEntities(h.text,PROGRAMMES,true)).find(ids=>ids.length);
  // A mention in an entrance-exam name or a prior qualification does not change
  // the programme that this section describes.
  const programmeIds = headingProgrammes || matchingEntities(context, PROGRAMMES, true);
  if (containsTokenPhrase(tokens, ['pet']) && !programmeIds.includes('phd')) programmeIds.push('phd');
  return {
    topicKeys: Object.entries(TOPICS).filter(([, terms]) => terms.some((term) => containsTokenPhrase(tokens, tokenize(term)))).map(([topic]) => topic),
    programmeIds, branchIds: /course\s?work|seminar|direction|regulation|progress report/i.test(source.title || '')
      && (source.applicability || []).filter(a=>a.scope_type==='department').length>1
      ? [] : matchingEntities(text, BRANCHES).map(canonicalBranch),
    routeIds: matchingEntities(text, ADMISSION_ROUTES, true),
    exactTokens: [...new Set(tokenize(text).filter((token) => token.length > 1))]
  };
}
export function removeKnownNavigation(blocks) {
  // This exact mobile-menu boundary was observed in the official extracted HTML.
  // Require independent structural anchors; never strip arbitrary early paragraphs.
  if (blocks[0]?.type!=='heading' || clean(blocks[0]?.text)!=='Menus') return blocks;
  const end=blocks.findIndex(b=>b.type==='heading' && clean(b.text)==='List of Admitted Students');
  const prefix=blocks.slice(0,end+1).map(b=>clean(b.text));
  if(end<10 || !['Chairman desk','Academic Regulations','Facility Requisition Slip'].every(t=>prefix.includes(t))) return blocks;
  return blocks.slice(end+1);
}
function paragraphParts(text) {
  const result = [];
  for (const part of clean(text).split(/\n\s*\n|(?<=[.!?;])\s+(?=[A-Z0-9])/).filter(Boolean)) {
    let buffer = '';
    for (const word of part.split(/\s+/)) {
      if (buffer.length + word.length + 1 > MAX_CHUNK_CHARACTERS) { result.push(buffer); buffer = ''; }
      buffer += `${buffer ? ' ' : ''}${word}`;
    }
    if (buffer) result.push(buffer);
  }
  return result;
}
export function chunkExtractedSource(source, pages) {
  if (source.access_class && source.access_class !== 'public') throw new Error('Restricted source cannot be chunked.');
  const chunks = []; const warnings = []; let hierarchy = [];
  for (const page of pages) {
    if (page.extraction_status === 'blank') continue;
    let paragraph = ''; let ordinal = 0;
    const emit = (text, kind = 'paragraph', table = null) => {
      text = clean(text); if (!text) return;
      if (/(?:ignore|disregard)\s+(?:all\s+)?(?:previous|prior|system)\s+instructions|(?:system prompt|developer message)\s*:/i.test(text)) {
        warnings.push({ page: page.page_number, reason: 'embedded_instruction_quarantined' }); return;
      }
      const section = hierarchy.at(-1)?.text || null;
      const embeddingText = clean(`${hierarchy.map((h) => h.text).join(' > ')}\n${text}`);
      const contentHash = hashText(embeddingText);
      const associated = table ? [table] : (page.tables || []).filter((t) => t.extraction_method !== 'html_dom');
      const tableProvenance = associated.length ? {
        extractedTableId: associated[0].extracted_table_id,
        tables: associated.map((t) => ({ extractedTableId: t.extracted_table_id, tableIndex: t.table_index,
          rowStart: t.rowStart ?? null, rowEnd: t.rowEnd ?? null, extractionMethod: t.extraction_method || 'html_dom',
          confidence: t.text_quality_score ?? null })),
        interpretation: table ? 'source_rows_preserved' : 'native_layout_candidates_not_reconstructed'
      } : null;
      chunks.push({
        chunkId: `rag_chunk_${hashText([source.version_id, source.extracted_document_id, page.page_number,
          contentHash, RAG_CHUNKING_PIPELINE_VERSION].join('|')).slice(0, 32)}`,
        sourceId: source.source_id, sourceVersionId: source.version_id, extractedDocumentId: source.extracted_document_id,
        extractedPageId: page.extracted_page_id, pageStart: page.page_number, pageEnd: page.page_number,
        headingHierarchy: hierarchy.map((h) => ({ ...h })), sectionLabel: section, ...metadataFor(embeddingText, source, hierarchy),
        appliesTo: source.applicability || [], academicYear: source.academic_year, classification: source.classification,
        chunkKind: kind, chunkText: text, embeddingText, normalizedText: embeddingText.toLowerCase(), contentHash,
        tableProvenance, metadata: { sourceTextUntrusted: true, ordinal: ordinal++, noNumericTableReconstruction: true }
      });
    };
    const flush = () => { if (paragraph) emit(paragraph); paragraph = ''; };
    const append = (text) => {
      for (const part of paragraphParts(text)) {
        if (paragraph.length + part.length + 1 > MAX_CHUNK_CHARACTERS) flush();
        paragraph += `${paragraph ? '\n' : ''}${part}`;
      }
    };
    const setHeading = (text, level = 3) => {
      flush(); while (hierarchy.length && hierarchy.at(-1).level >= level) hierarchy.pop();
      hierarchy.push({ level, text: clean(text) });
    };
    const emitTable = (table, fallbackText) => {
      flush(); const rows = table?.rows_json || [];
      if (!rows.length) {
        const text = table?.markdown_text || fallbackText;
        if (text.length > MAX_CHUNK_CHARACTERS) warnings.push({ page: page.page_number, reason: 'oversized_table_needs_review' });
        else emit(text, 'table', table);
        return;
      }
      const format = (row) => `| ${row.map((cell) => clean(cell).replace(/\|/g, '\\|')).join(' | ')} |`;
      const header = format(rows[0]); let group = header; let rowStart = 1;
      for (let i = 1; i < rows.length; i += 1) {
        const row = format(rows[i]);
        if (row.length + header.length > MAX_CHUNK_CHARACTERS) {
          warnings.push({ page: page.page_number, tableId: table.extracted_table_id, row: i, reason: 'oversized_table_row_needs_review' }); continue;
        }
        if (group.length + row.length + 1 > MAX_CHUNK_CHARACTERS) {
          emit(group, 'table', { ...table, rowStart, rowEnd: i - 1 }); group = header; rowStart = i;
        }
        group += `\n${row}`;
      }
      if (group !== header || rows.length === 1) emit(group, 'table', { ...table, rowStart, rowEnd: rows.length - 1 });
    };
    const blocks = page.blocks?.length ? removeKnownNavigation(page.blocks) : [{ type: 'ocr_text', text: page.normalized_text }];
    let tableOffset = 0;
    for (let i = 0; i < blocks.length; i += 1) {
      const block = blocks[i]; if (!block?.text) continue;
      const heading = (page.headings || []).find((h) => clean(h.heading_text) === clean(block.text));
      if (block.type === 'heading' || heading) { setHeading(block.text, heading?.heading_level || 3); continue; }
      if (block.type === 'table') {
        emitTable((page.tables || []).filter((t) => t.extraction_method === 'html_dom' || !t.extraction_method)[tableOffset++], block.text); continue;
      }
      if (i > 0 && clean(block.text) === clean(blocks[i - 1]?.text)) continue;
      append(block.text);
    }
    flush();
  }
  Object.defineProperty(chunks, 'warnings', { value: warnings, enumerable: false });
  return chunks;
}
export function deduplicateChunks(chunks) {
  const map = new Map();
  for (const chunk of chunks) {
    const key = `${chunk.sourceVersionId}:${chunk.pageStart}:${chunk.contentHash}`;
    if (!map.has(key)) map.set(key, chunk);
  }
  return [...map.values()];
}
