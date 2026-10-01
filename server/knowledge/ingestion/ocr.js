import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createWorker } from 'tesseract.js';
import { cleanText, textStatistics } from './cleanText.js';

export function createTesseractOcrEngine({
  language = 'eng',
  logger,
  cachePath = path.join(os.tmpdir(), 'svpcet-tesseract-cache')
} = {}) {
  let workerPromise = null;
  const getWorker = async () => {
    if (!workerPromise) {
      await fs.mkdir(cachePath, { recursive: true });
      workerPromise = createWorker(language, undefined, {
        cachePath,
        ...(logger ? { logger } : {})
      });
    }
    return workerPromise;
  };
  return {
    async recognizeImage(imageBuffer) {
      const worker = await getWorker();
      const result = await worker.recognize(imageBuffer);
      const text = cleanText(result.data?.text || '');
      const statistics = textStatistics(text);
      return {
        text,
        confidence: Number(((result.data?.confidence || 0) / 100).toFixed(4)),
        statistics
      };
    },
    async close() {
      if (!workerPromise) return;
      const worker = await workerPromise;
      await worker.terminate();
      workerPromise = null;
    }
  };
}
