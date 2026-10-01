import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { getKnowledgeDatabase } from '../db/knowledge.js';
import { getIngestionConfig } from '../knowledge/ingestion/config.js';
import { ingestRegisteredSourceVersion } from '../knowledge/ingestion/ingestRegisteredSource.js';
import { createTesseractOcrEngine } from '../knowledge/ingestion/ocr.js';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(scriptDirectory, '..', '.env') });
const rowsFrom = (result) => Array.isArray(result) ? result : (result?.rows || []);

function parseArguments(argv) {
  const argumentsMap = new Map();
  const flags = new Set();
  for (const argument of argv) {
    if (!argument.startsWith('--')) continue;
    const [key, value] = argument.slice(2).split('=', 2);
    if (value === undefined) flags.add(key);
    else argumentsMap.set(key, value);
  }
  return {
    versionId: argumentsMap.get('version-id') || null,
    sourceId: argumentsMap.get('source-id') || null,
    kind: argumentsMap.get('kind') || null,
    limit: Math.max(1, Math.min(100, Number(argumentsMap.get('limit') || 10))),
    includeRestricted: flags.has('include-restricted'),
    force: flags.has('force'),
    disableOcr: argumentsMap.get('ocr') === 'off'
  };
}

async function selectVersions(database, options) {
  const conditions = ['sv.is_active', 's.active'];
  const parameters = [];
  if (options.versionId) {
    parameters.push(options.versionId);
    conditions.push(`sv.version_id = $${parameters.length}`);
  }
  if (options.sourceId) {
    parameters.push(options.sourceId);
    conditions.push(`s.source_id = $${parameters.length}`);
  }
  if (options.kind) {
    parameters.push(options.kind === 'pdf' ? 'application/pdf' : 'text/html');
    conditions.push(`sv.mime_type = $${parameters.length}`);
  }
  if (!options.includeRestricted) conditions.push("s.access_class = 'public'");
  parameters.push(options.limit);
  return rowsFrom(await database.query(
    `SELECT sv.version_id, s.source_id, s.title, s.access_class, s.classification, sv.mime_type
     FROM knowledge.source_versions sv
     JOIN knowledge.sources s ON s.source_id = sv.source_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY s.classification = 'current' DESC, s.source_id
     LIMIT $${parameters.length}`,
    parameters
  ));
}

export async function runIngestionCli(argv = process.argv.slice(2), {
  database = getKnowledgeDatabase(),
  env = process.env
} = {}) {
  const options = parseArguments(argv);
  const config = getIngestionConfig({ env });
  const ocrEngine = createTesseractOcrEngine({
    language: config.ocrLanguage,
    cachePath: config.ocrCachePath
  });
  const versions = await selectVersions(database, options);
  const results = [];

  try {
    for (const source of versions) {
      try {
        const result = await ingestRegisteredSourceVersion({
          database,
          versionId: source.version_id,
          force: options.force,
          env: options.disableOcr ? { ...env, KNOWLEDGE_OCR_ENABLED: 'false' } : env,
          ocrEngine
        });
        results.push({
          sourceId: source.source_id,
          versionId: source.version_id,
          classification: source.classification,
          accessClass: source.access_class,
          ...result
        });
      } catch (error) {
        results.push({
          ok: false,
          sourceId: source.source_id,
          versionId: source.version_id,
          errorCode: 'ingestion_exception',
          error: error.message
        });
      }
    }
  } finally {
    await ocrEngine.close();
  }

  const report = {
    ok: results.every(({ ok, skipped }) => ok || skipped),
    selected: versions.length,
    succeeded: results.filter(({ ok, skipped }) => ok && !skipped).length,
    skipped: results.filter(({ skipped }) => skipped).length,
    partial: results.filter(({ status }) => status === 'partially_succeeded').length,
    failed: results.filter(({ ok, skipped }) => !ok && !skipped).length,
    statistics: results.reduce((totals, result) => {
      for (const key of ['totalPages', 'extractedPages', 'nativePages', 'ocrPages', 'failedPages', 'weakPages', 'totalCharacters']) {
        totals[key] += Number(result.statistics?.[key] || 0);
      }
      return totals;
    }, { totalPages: 0, extractedPages: 0, nativePages: 0, ocrPages: 0, failedPages: 0, weakPages: 0, totalCharacters: 0 }),
    results
  };
  return report;
}

async function main() {
  const report = await runIngestionCli();
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Knowledge ingestion failed: ${error.message}`);
    process.exitCode = 1;
  });
}
