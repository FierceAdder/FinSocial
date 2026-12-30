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

async function inspect() {
  const db = new PrismaClient();
  try {
    const rows = await db.$queryRaw`SELECT table_name::text AS t, column_name::text AS c FROM information_schema.columns WHERE table_schema = current_schema()`;
    const tables = {};
    for (const { t, c } of rows) (tables[t] ||= []).push(c);
    const historyRows = tables._prisma_migrations
      ? (await db.$queryRaw`SELECT count(*)::int AS n FROM _prisma_migrations`)[0].n
      : 0;
    return { tables, historyRows };
  } finally {
    await db.$disconnect();
  }
}

/** Table name to column names, as the baseline SQL creates them. */
function baselineColumns(sql) {
  return Object.fromEntries([...sql.matchAll(/CREATE TABLE "(\w+)" \(([\s\S]*?)\n\);/g)]
    .map(([, table, body]) => [table, [...body.matchAll(/^\s+"(\w+)"/gm)].map((m) => m[1])]));
}

/** What must happen before `migrate deploy`: nothing, 'create' the baseline tables, or just 'record' them. */
function prepareStep({ tables, historyRows }, baseline) {
  // An empty history table is what a boot killed during `resolve` leaves behind: not history.
  const names = Object.keys(tables).filter((t) => t !== '_prisma_migrations');
  // With history, or on an empty database, `migrate deploy` does everything.
  if (historyRows || !names.length) return null;

  const appTables = Object.keys(baseline);
  const missing = appTables.filter((t) => !tables[t]);
  if (missing.length === appTables.length) return 'create';
  if (missing.length) {
    throw new Error(`Database has only some app tables (missing: ${missing.join(', ')}). Fix it by hand; nothing was changed.`);
  }
  const columns = appTables.flatMap((t) => baseline[t].filter((c) => !tables[t].includes(c)).map((c) => `${t}.${c}`));
  if (columns.length) {
    throw new Error(`Database is missing columns (${columns.join(', ')}). Add them by hand; nothing was changed.`);
  }
  return 'record';
}

async function main() {
  const step = prepareStep(await inspect(), baselineColumns(fs.readFileSync(baselineFile, 'utf8')));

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

module.exports = { prepareStep, baselineColumns };
