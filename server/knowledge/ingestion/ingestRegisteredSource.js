import crypto from 'node:crypto';
import { acquireRegisteredSourceVersion, loadRegisteredSourceVersion } from './acquireRegisteredSource.js';
import { getIngestionConfig } from './config.js';
import { extractHtml } from './extractHtml.js';
import { extractPdf } from './extractPdf.js';
import { reviewedBlankPages } from './blankPageReviews.js';
import { stageReplacementSourceVersion } from './stageSourceVersion.js';
import {
  failIngestionRun,
  findReusableExtraction,
  persistExtraction,
  recordAcquisitionAttempt,
  recordExtractionFailure,
  startIngestionRun
} from './persistExtraction.js';

export async function ingestRegisteredSourceVersion({
  database,
  versionId,
  force = false,
  env = process.env,
  fetchImpl = fetch,
  ocrEngine = null
}) {
  const config = getIngestionConfig({ env });
  let record = await loadRegisteredSourceVersion(database, versionId);
  if (!record.source_is_active) throw new Error('Registered source is inactive.');

  if (!force) {
    const reusable = await findReusableExtraction(database, record, config.pipelineVersion);
    if (reusable?.is_active) {
      return {
        ok: true,
        skipped: true,
        reason: 'active_version_already_ingested',
        sourceId: record.source_id,
        versionId,
        extractedDocumentId: reusable.extracted_document_id
      };
    }
  }

  let ingestionRunId;
  try {
    const acquisition = await acquireRegisteredSourceVersion(record, {
      fetchImpl,
      timeoutMs: config.fetchTimeoutMs,
      maxBytes: config.maxSourceBytes,
      allowContentChange: true
    });
    if (acquisition.ok && acquisition.replacementDetected) {
      versionId = await stageReplacementSourceVersion(database, record, acquisition);
      record = await loadRegisteredSourceVersion(database, versionId);
    }
    ingestionRunId = `ingestion_${crypto.randomUUID()}`;
    await startIngestionRun(database, record, { ingestionRunId, pipelineVersion: config.pipelineVersion });
    await recordAcquisitionAttempt(database, record, acquisition, ingestionRunId);
    if (!acquisition.ok) {
      const message = `Registered source acquisition failed: ${acquisition.errorCode}.`;
      await recordExtractionFailure(database, record, ingestionRunId, {
        code: acquisition.errorCode,
        message
      });
      await failIngestionRun(database, ingestionRunId, { code: acquisition.errorCode, message });
      return { ok: false, sourceId: record.source_id, versionId, ingestionRunId, errorCode: acquisition.errorCode };
    }

    const extraction = acquisition.kind === 'pdf'
      ? await extractPdf(acquisition.body, {
        ocrEngine,
        ocrEnabled: config.ocrEnabled,
        weakPageMinimumCharacters: config.weakPageMinimumCharacters,
        weakPageMinimumWords: config.weakPageMinimumWords,
        ocrScale: config.ocrScale,
        maxRenderPixels: config.maxRenderPixels,
        blankPageMaxInkRatio: config.blankPageMaxInkRatio,
        reviewedBlankPageNumbers: reviewedBlankPages(acquisition.contentHash)
      })
      : extractHtml(acquisition.body, { finalUrl: acquisition.finalUrl });

    const persisted = await persistExtraction(database, record, acquisition, extraction, {
      ingestionRunId,
      pipelineVersion: config.pipelineVersion
    });
    return {
      ok: extraction.status === 'succeeded',
      status: extraction.status,
      sourceId: record.source_id,
      versionId: record.version_id,
      ingestionRunId,
      ...persisted,
      statistics: extraction.statistics
    };
  } catch (error) {
    try {
      if (!ingestionRunId) throw new Error('No ingestion run was created.');
      await recordExtractionFailure(database, record, ingestionRunId, {
        code: 'ingestion_exception',
        message: error.message
      });
      await failIngestionRun(database, ingestionRunId, {
        code: 'ingestion_exception',
        message: 'Ingestion failed before activation. The previous active extraction remains unchanged.'
      });
    } catch (_persistenceError) {
      // The original failure is more useful. No activation is attempted before complete persistence.
    }
    throw error;
  }
}
