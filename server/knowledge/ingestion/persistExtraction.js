import crypto from 'node:crypto';

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
const stableId = (prefix, value) => `${prefix}_${sha256(value).slice(0, 32)}`;
const rowsFrom = (result) => Array.isArray(result) ? result : (result?.rows || []);

export async function findReusableExtraction(database, record, pipelineVersion) {
  const rows = rowsFrom(await database.query(
    `SELECT extracted_document_id, extraction_status, is_active
     FROM knowledge.extracted_documents
     WHERE source_id = $1 AND version_id = $2 AND pipeline_version = $3
       AND extraction_status = 'succeeded'
     ORDER BY is_active DESC, created_at DESC
     LIMIT 1`,
    [record.source_id, record.version_id, pipelineVersion]
  ));
  return rows[0] || null;
}

export async function startIngestionRun(database, record, { ingestionRunId, pipelineVersion }) {
  await database.query(
    `INSERT INTO knowledge.ingestion_runs (
       ingestion_run_id, source_id, version_id, status, pipeline_version,
       access_class, public_retrieval, metadata
     ) VALUES ($1, $2, $3, 'started', $4, $5, FALSE, $6::jsonb)`,
    [
      ingestionRunId,
      record.source_id,
      record.version_id,
      pipelineVersion,
      record.access_class,
      JSON.stringify({ registeredPublicRetrieval: record.public_retrieval })
    ]
  );
}

export async function recordAcquisitionAttempt(database, record, acquisition, ingestionRunId) {
  const acquisitionAttemptId = stableId(
    'acquisition',
    `${ingestionRunId}|${acquisition.requestedUrl}|${Date.now()}|${crypto.randomUUID()}`
  );
  await database.query(
    `INSERT INTO knowledge.source_acquisition_attempts (
       acquisition_attempt_id, source_id, requested_url, final_url, status,
       http_status, content_type, byte_length, content_hash_sha256,
       redirect_chain, whitelist_result, error_code, error_summary, metadata
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14::jsonb)`,
    [
      acquisitionAttemptId,
      record.source_id,
      acquisition.requestedUrl,
      acquisition.finalUrl,
      acquisition.ok ? 'succeeded' : 'failed',
      acquisition.httpStatus || null,
      acquisition.contentType || null,
      acquisition.byteLength ?? null,
      acquisition.ok ? acquisition.contentHash : null,
      JSON.stringify(acquisition.redirectChain || []),
      acquisition.whitelistResult || 'manual_review',
      acquisition.errorCode || null,
      acquisition.ok ? null : `Acquisition failed: ${acquisition.errorCode || 'unknown_error'}.`,
      JSON.stringify({ ingestionRunId })
    ]
  );
  return acquisitionAttemptId;
}

export async function recordExtractionFailure(database, record, ingestionRunId, failure) {
  const id = stableId(
    'extraction_failure',
    `${ingestionRunId}|${failure.pageNumber || 'document'}|${failure.code}|${crypto.randomUUID()}`
  );
  await database.query(
    `INSERT INTO knowledge.extraction_failures (
       extraction_failure_id, ingestion_run_id, source_id, version_id,
       page_number, error_code, error_summary, retryable, metadata
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
    [
      id,
      ingestionRunId,
      record.source_id,
      record.version_id,
      failure.pageNumber || null,
      failure.code,
      String(failure.message || failure.code).slice(0, 1000),
      failure.retryable !== false,
      JSON.stringify(failure.metadata || {})
    ]
  );
}

export async function failIngestionRun(database, ingestionRunId, { code, message }) {
  await database.query(
    `UPDATE knowledge.ingestion_runs
     SET status = 'failed', error_code = $2, error_summary = $3, finished_at = NOW()
     WHERE ingestion_run_id = $1`,
    [ingestionRunId, code, String(message || code).slice(0, 1000)]
  );
}

function normalizedDocumentHash(extraction) {
  return sha256(extraction.pages.map((page) => (
    `--- page ${page.pageNumber} ---\n${page.normalizedText}`
  )).join('\n'));
}

function pageStatus(status) {
  if (status === 'succeeded') return 'extracted';
  if (status === 'weak') return 'weak';
  if (status === 'blank') return 'blank';
  return 'unreadable';
}

export async function persistExtraction(database, record, acquisition, extraction, {
  ingestionRunId,
  pipelineVersion
}) {
  const extractedDocumentId = stableId(
    'extracted_document',
    `${record.version_id}|${pipelineVersion}|${ingestionRunId}`
  );
  const statistics = extraction.statistics;
  await database.query(
    `INSERT INTO knowledge.extracted_documents (
       extracted_document_id, ingestion_run_id, source_id, version_id,
       pipeline_version, source_kind, normalized_content_hash_sha256,
       document_title, extraction_status, classification, access_class,
       public_retrieval, is_active, total_pages, extracted_pages, native_pages,
       ocr_pages, failed_pages, weak_pages, blank_pages, total_characters, metadata
     ) VALUES (
       $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,FALSE,FALSE,
       $12,$13,$14,$15,$16,$17,$18,$19,$20::jsonb
     )`,
    [
      extractedDocumentId,
      ingestionRunId,
      record.source_id,
      record.version_id,
      pipelineVersion,
      extraction.sourceKind,
      normalizedDocumentHash(extraction),
      extraction.title || record.title || record.file_name,
      extraction.status,
      record.classification,
      record.access_class,
      statistics.totalPages,
      statistics.extractedPages,
      statistics.nativePages,
      statistics.ocrPages,
      statistics.failedPages,
      statistics.weakPages,
      statistics.blankPages || 0,
      statistics.totalCharacters,
      JSON.stringify({
        ...extraction.metadata,
        acquiredUrl: acquisition.finalUrl,
        registeredPublicRetrieval: record.public_retrieval,
        activationPolicy: 'full_success_only'
      })
    ]
  );

  for (const page of extraction.pages) {
    const extractedPageId = stableId('extracted_page', `${extractedDocumentId}|${page.pageNumber}`);
    await database.query(
      `INSERT INTO knowledge.extracted_pages (
         extracted_page_id, extracted_document_id, source_id, version_id,
         page_number, extraction_method, extraction_status, native_text,
         ocr_text, normalized_text, character_count, word_count,
         text_quality_score, is_weak, is_image_only, access_class,
         public_retrieval, blocks, metadata
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,FALSE,$17::jsonb,$18::jsonb)`,
      [
        extractedPageId,
        extractedDocumentId,
        record.source_id,
        record.version_id,
        page.pageNumber,
        page.extractionMethod,
        pageStatus(page.extractionStatus),
        page.nativeText,
        page.ocrText,
        page.normalizedText,
        page.normalizedCharacterCount,
        page.wordCount,
        page.qualityScore,
        page.isWeak,
        !page.nativeText && page.hasImages,
        record.access_class,
        JSON.stringify(page.blocks || []),
        JSON.stringify({
          ...page.metadata,
          ocrConfidence: page.ocrConfidence,
          boilerplateRemoved: page.boilerplateRemoved || []
        })
      ]
    );

    for (const [headingIndex, heading] of (page.headings || []).entries()) {
      await database.query(
        `INSERT INTO knowledge.extracted_headings (
           extracted_heading_id, extracted_document_id, page_number,
           heading_index, heading_level, heading_text, extraction_method,
           bounding_box, metadata
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb)`,
        [
          stableId('extracted_heading', `${extractedDocumentId}|${page.pageNumber}|${headingIndex}`),
          extractedDocumentId,
          page.pageNumber,
          headingIndex,
          heading.level,
          heading.text,
          extraction.sourceKind === 'html' ? 'html_dom' : 'native_layout',
          JSON.stringify(heading.position || null),
          JSON.stringify({})
        ]
      );
    }

    for (const [tableOffset, table] of (page.tables || []).entries()) {
      const columnCount = table.rows.length ? Math.max(...table.rows.map((row) => row.length)) : 0;
      await database.query(
        `INSERT INTO knowledge.extracted_tables (
           extracted_table_id, extracted_document_id, page_number, table_index,
           extraction_method, row_count, column_count, rows_json, markdown_text,
           bounding_box, text_quality_score, access_class, public_retrieval, metadata
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10::jsonb,$11,$12,FALSE,$13::jsonb)`,
        [
          stableId('extracted_table', `${extractedDocumentId}|${page.pageNumber}|${tableOffset}`),
          extractedDocumentId,
          page.pageNumber,
          tableOffset,
          table.extractionMethod,
          table.rows.length,
          columnCount,
          JSON.stringify(table.rows),
          table.markdown,
          JSON.stringify(table.bbox || null),
          table.confidence,
          record.access_class,
          JSON.stringify({})
        ]
      );
    }

    if (page.failure || ['failed', 'unreadable'].includes(page.extractionStatus)) {
      await recordExtractionFailure(database, record, ingestionRunId, {
        pageNumber: page.pageNumber,
        code: page.failure?.code || 'page_unreadable',
        message: page.failure?.message || 'The page produced no usable searchable content.'
      });
    }
  }

  await database.query(
    `UPDATE knowledge.ingestion_runs
     SET status = $2, source_kind = $3, acquired_content_hash_sha256 = $4,
         total_pages = $5, extracted_pages = $6, native_pages = $7,
         ocr_pages = $8, failed_pages = $9, weak_pages = $10,
         total_characters = $11, finished_at = NOW()
     WHERE ingestion_run_id = $1`,
    [
      ingestionRunId,
      extraction.status,
      extraction.sourceKind,
      acquisition.contentHash,
      statistics.totalPages,
      statistics.extractedPages,
      statistics.nativePages,
      statistics.ocrPages,
      statistics.failedPages,
      statistics.weakPages,
      statistics.totalCharacters
    ]
  );

  let activation = null;
  if (extraction.status === 'succeeded') {
    activation = rowsFrom(await database.query(
      'SELECT * FROM knowledge.activate_extracted_document($1, $2::jsonb)',
      [extractedDocumentId, JSON.stringify({ pipelineVersion, ingestionRunId })]
    ))[0] || null;
  }

  return { extractedDocumentId, activation };
}
