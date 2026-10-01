import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { getKnowledgeConfig } from '../config/knowledge.js';
import { getKnowledgeDatabase } from './knowledge.js';

const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
const defaultMigrationsDirectory = path.join(moduleDirectory, 'migrations', 'knowledge');
const serverEnvPath = path.join(moduleDirectory, '..', '.env');
const STATEMENT_BREAKPOINT = /^\s*--\s*statement-breakpoint\s*$/gm;

export function splitMigrationStatements(contents) {
  return contents
    .split(STATEMENT_BREAKPOINT)
    .map((statement) => statement.trim())
    .filter(Boolean);
}

function rowsFrom(result) {
  return Array.isArray(result) ? result : (result?.rows || []);
}

async function readMigrations(migrationsDirectory) {
  const fileNames = (await fs.readdir(migrationsDirectory))
    .filter((fileName) => /^\d+_.+\.sql$/.test(fileName))
    .sort();

  return Promise.all(fileNames.map(async (fileName) => {
    const contents = await fs.readFile(path.join(migrationsDirectory, fileName), 'utf8');
    return {
      version: fileName.split('_', 1)[0],
      name: fileName,
      checksum: crypto.createHash('sha256').update(contents).digest('hex'),
      statements: splitMigrationStatements(contents)
    };
  }));
}

export async function runKnowledgeMigrations({
  env = process.env,
  query,
  migrationsDirectory = defaultMigrationsDirectory
} = {}) {
  const config = getKnowledgeConfig({ env });
  if (!config.configured) throw new Error('KNOWLEDGE_DATABASE_URL is required to run knowledge migrations.');

  const database = query || getKnowledgeDatabase({ env });
  const migrations = await readMigrations(migrationsDirectory);
  const bootstrap = migrations.find((migration) => migration.version === '000');
  if (!bootstrap) throw new Error('Knowledge migration 000 is required.');

  for (const statement of bootstrap.statements) await database.query(statement);

  const appliedRows = rowsFrom(await database.query(
    'SELECT version, checksum_sha256 FROM knowledge.schema_migrations ORDER BY version'
  ));
  const appliedByVersion = new Map(appliedRows.map((row) => [String(row.version), row.checksum_sha256]));
  const applied = [];
  const skipped = ['000'];

  for (const migration of migrations.filter(({ version }) => version !== '000')) {
    const existingChecksum = appliedByVersion.get(migration.version);
    if (existingChecksum) {
      if (existingChecksum !== migration.checksum) {
        throw new Error(`Knowledge migration ${migration.version} checksum does not match the applied migration.`);
      }
      skipped.push(migration.version);
      continue;
    }

    // Statements are intentionally idempotent. Neon HTTP does not guarantee that
    // independent query calls share a transaction, so an interrupted migration can
    // safely be rerun until its migration record is written.
    for (const statement of migration.statements) await database.query(statement);
    await database.query(
      `INSERT INTO knowledge.schema_migrations (version, name, checksum_sha256)
       VALUES ($1, $2, $3)`,
      [migration.version, migration.name, migration.checksum]
    );
    applied.push(migration.version);
  }

  await database.query(
    `INSERT INTO knowledge.settings (key, value, updated_at)
     VALUES ('active_academic_year', $1, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [config.activeAcademicYear]
  );
  await database.query(
    `INSERT INTO knowledge.settings (key, value, updated_at)
     VALUES ('embedding_model', $1, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [config.embeddingModel]
  );
  await database.query(
    `INSERT INTO knowledge.settings (key, value, updated_at)
     VALUES ('embedding_dimension', $1, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [String(config.embeddingDimension)]
  );
  await database.query(
    `INSERT INTO knowledge.settings (key, value)
     VALUES ('knowledge_generation', '0')
     ON CONFLICT (key) DO NOTHING`
  );
  await database.query(
    `UPDATE knowledge.academic_years
     SET is_active = FALSE,
         lifecycle_status = CASE WHEN lifecycle_status = 'current' THEN 'historical' ELSE lifecycle_status END,
         updated_at = NOW()
     WHERE is_active AND academic_year <> $1`,
    [config.activeAcademicYear]
  );
  await database.query(
    `INSERT INTO knowledge.academic_years (
       academic_year,
       lifecycle_status,
       is_active,
       updated_at
     ) VALUES ($1, 'current', TRUE, NOW())
     ON CONFLICT (academic_year) DO UPDATE
     SET lifecycle_status = 'current', is_active = TRUE, updated_at = NOW()`,
    [config.activeAcademicYear]
  );

  return {
    schema: config.schema,
    activeAcademicYear: config.activeAcademicYear,
    embeddingModel: config.embeddingModel,
    embeddingDimension: config.embeddingDimension,
    applied,
    skipped
  };
}

async function main() {
  dotenv.config({ path: serverEnvPath });
  const result = await runKnowledgeMigrations();
  console.log(JSON.stringify({ ok: true, ...result }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Knowledge migration failed: ${error.message}`);
    process.exitCode = 1;
  });
}
