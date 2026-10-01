import os from 'node:os';
import path from 'node:path';

export const INGESTION_PIPELINE_VERSION = 'stage5-v2-verified-blank-pages';
export const MAX_SOURCE_BYTES = 50 * 1024 * 1024;
export const FETCH_TIMEOUT_MS = 30_000;
export const MAX_REDIRECTS = 8;
export const WEAK_PAGE_MIN_CHARACTERS = 80;
export const WEAK_PAGE_MIN_WORDS = 15;
export const OCR_RENDER_SCALE = 2;
export const OCR_MAX_PIXELS = 14_000_000;
export const BLANK_PAGE_MAX_INK_RATIO = 0.0015;

export function getIngestionConfig({ env = process.env } = {}) {
  return {
    pipelineVersion: env.KNOWLEDGE_INGESTION_PIPELINE_VERSION || INGESTION_PIPELINE_VERSION,
    ocrEnabled: !new Set(['0', 'false', 'off', 'no']).has(
      String(env.KNOWLEDGE_OCR_ENABLED ?? 'true').trim().toLowerCase()
    ),
    ocrLanguage: (env.KNOWLEDGE_OCR_LANGUAGE || 'eng').trim(),
    ocrCachePath: env.KNOWLEDGE_OCR_CACHE_PATH || path.join(os.tmpdir(), 'svpcet-tesseract-cache'),
    fetchTimeoutMs: Number(env.KNOWLEDGE_FETCH_TIMEOUT_MS || FETCH_TIMEOUT_MS),
    maxSourceBytes: Number(env.KNOWLEDGE_MAX_SOURCE_BYTES || MAX_SOURCE_BYTES),
    ocrScale: Number(env.KNOWLEDGE_OCR_RENDER_SCALE || OCR_RENDER_SCALE),
    maxRenderPixels: Number(env.KNOWLEDGE_OCR_MAX_PIXELS || OCR_MAX_PIXELS),
    blankPageMaxInkRatio: Number(env.KNOWLEDGE_BLANK_PAGE_MAX_INK_RATIO || BLANK_PAGE_MAX_INK_RATIO)
  };
}
