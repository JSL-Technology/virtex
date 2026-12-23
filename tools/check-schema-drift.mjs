#!/usr/bin/env node
/**
 * Prove that the migrations and the entity definitions describe the same schema.
 *
 * The failure this guards against is silent and expensive: an entity gains a column, nobody
 * writes the migration, and the code works locally (where `synchronize` once ran) while every
 * real environment is missing the column. Running it in CI turns "the migrations are up to date"
 * from an assumption into a checked fact.
 *
 * How it works: provision a scratch database purely from `migration:run`, then ask TypeORM to
 * generate a migration against it. A correct repository produces nothing to generate — TypeORM
 * exits non-zero with "No changes in database schema were found".
 *
 * Requires a reachable Postgres; the connection comes from the usual DB_* variables. The scratch
 * database is named after DB_NAME with a `_drift` suffix and is dropped afterwards.
 *
 *   node tools/check-schema-drift.mjs
 */

import { execFileSync, execSync } from 'node:child_process';
import { mkdtempSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Database objects that TypeORM cannot express in entity metadata and will therefore always
 * report as drift. Each entry must name the object and say why it is unavoidable — an
 * unexplained entry here is how a real drift gets waved through.
 */
const UNMODELLED_OBJECTS = [
  {
    match:
      /idx_analytical_data_org_ledger_date|idx_analytical_data_account|UQ_analytical_report_data_line_ledger/,
    reason:
      'Indexes on the analytical_report_data materialized view. TypeORM ViewEntity has no @Index ' +
      'equivalent, so these can only be created by migration and will always read as drift. They ' +
      'are load-bearing for analytical reporting and must not be dropped. ' +
      '`UQ_analytical_report_data_line_ledger` is the unique index PostgreSQL REQUIRES before a ' +
      'materialized view can be refreshed CONCURRENTLY; without it every refresh takes an ' +
      'exclusive lock and analytical reporting blocks for its duration.',
  },
  {
    match: /IDX_workflow_definitions_published_trigger/,
    reason:
      'An expression index on `(trigger->>\'event\')`, partial on published definitions: it is how ' +
      'the event dispatcher finds the processes a business event starts without scanning every ' +
      'definition. TypeORM @Index takes column names only, so an expression index can exist only ' +
      'in a migration (WorkflowEngineHardening) and always reads as drift.',
  },
  {
    match: /IDX_taxpayer_registry_entries_name_search/,
    reason:
      'A full-text index over an expression, partial on companies: what makes finding one by name ' +
      'among half a million immediate. TypeORM @Index takes column names only, so it can exist only ' +
      'in its migration (TaxpayerRegistry) and always reads as drift.',
  },
  {
    match: /ALTER COLUMN "fx_rate_tolerance" SET DEFAULT/,
    reason:
      "A fractional default on a `decimal` column. TypeORM writes `SET DEFAULT '0.02'`, PostgreSQL " +
      'folds the constant and stores the default as `0.02`, and TypeORM then compares its own ' +
      "quoted form against the stored bare form and reports a difference. Verified by letting " +
      'TypeORM create the table itself with `synchronize`: it reports the identical drift against ' +
      'its own creation on the very next diff, so no migration can satisfy it. The column, its ' +
      'type and its default are all correct in both the entity and the database.',
  },
];

/** Columns the entities left behind and the previous version still reads: dropped one version later. */
const AWAITING_REMOVAL = JSON.parse(readFileSync(new URL('./db/awaiting-removal.json', import.meta.url), 'utf8'))
  .objects.filter(({ match }) => match)
  .map(({ match, what, why }) => ({ match: new RegExp(match), reason: `Awaiting its removal in the next version: ${what}. ${why}` }));
const EXPECTED = [...UNMODELLED_OBJECTS, ...AWAITING_REMOVAL];

const env = { ...process.env };
const baseName = env.DB_NAME || 'virtex';
const driftDb = `${baseName}_drift`;

const psql = (sql, db = 'postgres') =>
  execFileSync(
    'psql',
    ['-h', env.DB_HOST || 'localhost', '-p', env.DB_PORT || '5432', '-U', env.DB_USERNAME || 'postgres', '-d', db, '-v', 'ON_ERROR_STOP=1', '-c', sql],
    { env: { ...env, PGPASSWORD: env.DB_PASSWORD ?? '' }, stdio: ['ignore', 'pipe', 'pipe'] },
  ).toString();

let scratchDir;
try {
  psql(`DROP DATABASE IF EXISTS "${driftDb}"`);
  psql(`CREATE DATABASE "${driftDb}"`);

  const runEnv = { ...env, DB_NAME: driftDb };

  console.log('check-schema-drift: provisioning the scratch database from migrations…');
  execSync('npm run migration:run', { env: runEnv, stdio: 'inherit' });

  scratchDir = mkdtempSync(join(tmpdir(), 'schema-drift-'));
  console.log('check-schema-drift: diffing entities against the migrated schema…');

  let generated = false;
  try {
    execFileSync('npm', ['run', 'typeorm', '--', 'migration:generate', join(scratchDir, 'Drift')], {
      env: runEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    generated = true;
  } catch {
    // Non-zero exit is the success case: TypeORM found nothing to generate.
  }

  if (!generated && AWAITING_REMOVAL.length === 0) {
    console.log('\n  ✓ No schema drift: migrations and entities agree.\n');
    process.exit(0);
  }

  const file = readdirSync(scratchDir).find((f) => f.endsWith('-Drift.ts'));
  const body = file ? readFileSync(join(scratchDir, file), 'utf8') : '';
  // Only the up() body matters: down() is the inverse of the same statements, and matching on
  // text alone would attribute a down() statement to up() whenever the two happen to be equal.
  const downAt = body.indexOf('public async down');
  const upBody = downAt === -1 ? body : body.slice(0, downAt);
  const upStatements = [...upBody.matchAll(/queryRunner\.query\(`([^`]+)`/g)].map((m) => m[1].trim());

  const unexplained = upStatements.filter(
    (s) => !EXPECTED.some((allowed) => allowed.match.test(s)),
  );

  // An entry whose object is gone would hide the next one of that name.
  const idle = AWAITING_REMOVAL.filter((entry) => !upStatements.some((s) => entry.match.test(s)));
  if (idle.length) {
    console.error('\n  ✗ tools/db/awaiting-removal.json lists what is no longer in the schema:\n');
    idle.forEach((entry) => console.error(`    ${entry.reason}`));
    process.exit(1);
  }

  if (unexplained.length === 0) {
    console.log('\n  ✓ No schema drift beyond the documented objects.\n');
    for (const allowed of EXPECTED) console.log(`    · ${allowed.reason}`);
    console.log();
    process.exit(0);
  }

  console.error('\n  ✗ Schema drift detected. The entities and the migrations disagree:\n');
  unexplained.forEach((s) => console.error(`    ${s}`));
  console.error(
    '\n  Write a migration for these changes (npm run typeorm -- migration:generate ' +
      'apps/backend/api/src/app/database/migrations/<Name>) and commit it.\n',
  );
  process.exit(1);
} catch (e) {
  // Without this, a Postgres that is simply unreachable surfaces as Node dumping the raw stdout
  // and stderr Buffers of the failed `psql` as arrays of byte values — several screens of decimal
  // numbers, with the one line that says what went wrong nowhere in sight.
  const detail = [e?.stderr, e?.stdout]
    .map((b) => (b ? Buffer.from(b).toString().trim() : ''))
    .filter(Boolean)
    .join('\n');
  console.error('\n  ✗ check-schema-drift could not run:\n');
  console.error(`    ${detail || e?.message || String(e)}\n`);
  console.error(
    '    It needs a reachable Postgres. Set DB_HOST, DB_PORT, DB_USERNAME, DB_PASSWORD and\n' +
      '    DB_NAME; the scratch database is created and dropped by this script.\n',
  );
  process.exitCode = 1;
} finally {
  if (scratchDir) rmSync(scratchDir, { recursive: true, force: true });
  try {
    psql(`DROP DATABASE IF EXISTS "${driftDb}"`);
  } catch {
    /* best effort */
  }
}
