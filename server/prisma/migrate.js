/**
 * Boot-time migration. A database built by the old `db push` has the tables but no
 * migration history, so the baseline is recorded as applied instead of being run.
 * Never drops or pushes anything; any failure exits non-zero.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { PrismaClient } = require('@prisma/client');

const BASELINE = '20261230000000_baseline';
const baselineFile = path.join(__dirname, 'migrations', BASELINE, 'migration.sql');
const schema = path.join(__dirname, 'schema.prisma');

const prisma = (...args) => execFileSync('npx', ['prisma', ...args, '--schema', schema], { stdio: 'inherit' });

async function existingTables() {
  const db = new PrismaClient();
  try {
    const rows = await db.$queryRaw`SELECT tablename::text AS name FROM pg_tables WHERE schemaname = current_schema()`;
    return rows.map((r) => r.name);
  } finally {
    await db.$disconnect();
  }
}

/** What must happen before `migrate deploy`: nothing, 'create' the baseline tables, or just 'record' them. */
function prepareStep(tables, appTables) {
  // With history, or on an empty database, `migrate deploy` does everything.
  if (tables.includes('_prisma_migrations') || !tables.length) return null;
  const missing = appTables.filter((t) => !tables.includes(t));
  if (!missing.length) return 'record';
  if (missing.length === appTables.length) return 'create';
  throw new Error(`Database has only some app tables (missing: ${missing.join(', ')}). Fix it by hand; nothing was changed.`);
}

async function main() {
  const appTables = [...fs.readFileSync(baselineFile, 'utf8').matchAll(/CREATE TABLE "(\w+)"/g)].map((m) => m[1]);
  const step = prepareStep(await existingTables(), appTables);

  if (step === 'create') {
    // Only other services' tables (the AI service's): `migrate deploy` refuses a non-empty
    // database, so run the baseline by hand. It runs as one transaction.
    console.log('No app tables yet. Creating them alongside the existing tables...');
    prisma('db', 'execute', '--file', baselineFile);
  } else if (step === 'record') {
    console.log('Existing database without migration history. Recording the baseline as applied...');
  }
  if (step) prisma('migrate', 'resolve', '--applied', BASELINE);

  prisma('migrate', 'deploy');
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`Migration failed: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { prepareStep };
