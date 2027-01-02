#!/usr/bin/env node
/**
 * Application code reaches the database through `TenantUnitOfWork` — or is on the list of
 * exceptions, which can only shrink (AUDIT-006, ADR-0041).
 *
 * What is refused, in `apps/backend/api/src/app` outside specs, test support (`testing/` folders
 * and `*.testing.ts`, which the build leaves out: `support/test-support.mjs`) and the platform files
 * below:
 *
 *   - `@InjectRepository(…)`          → `@InjectTenantRepository(…)`
 *   - `@InjectDataSource(…)`          → inject `TenantUnitOfWork`
 *   - a value typed `: DataSource`    → `TenantUnitOfWork`, or `DataAccess` in a helper
 *   - `.createQueryRunner(…)`         → `TenantUnitOfWork.transaction`
 *   - `TypeOrmModule.forFeature(…)`   → `TenantDataModule.forFeature`
 *   - `….manager.connection`           → the unit of work; it is the pool, not a connection
 *
 * Each of these is a way to obtain a connection that is not the unit of work's: with the tenancy
 * patch gone, it is a connection without the tenant, where RLS shows the application nothing — or,
 * for a privileged role, everything.
 *
 * The baseline (`data-access.baseline.json`) counts, per file and rule, what has not been migrated
 * yet. This fails when a file goes over its count or a new file appears, and when a file comes in
 * UNDER its count: lower the baseline in the same change (`--prune` does it), so it only shrinks.
 *
 * The tools act as a company only through `asCompany` (`tools/verify/support/as-company.ts`), which
 * hands the work the unit of work's manager. `runAsTenantJob` is refused under `tools/`, with no
 * baseline: its work is handed nothing, so a tool reached for the application's `DataSource`
 * inside it — a pooled connection with no company, which as the owner sees every company and as
 * `virtex_app` sees none. That is how `verify:books-language`, `verify:fixed-assets` and four
 * others came to fail as `virtex_app` once the tenancy patch was gone.
 *
 *   node tools/verify/data-access.mjs           check
 *   node tools/verify/data-access.mjs --prune   lower the baseline to what is left (never raises it)
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { isTestSupport } from './support/test-support.mjs';

const ROOT = 'apps/backend/api/src/app';
const BASELINE = 'tools/verify/data-access.baseline.json';

/** Where reaching TypeORM directly is the job itself. Each says why; none of it is domain code. */
const PLATFORM = [
  { path: /^shared\/tenancy\//, why: 'The tenancy primitives: they open, stamp and return the connections everything else uses.' },
  { path: /^database\//, why: 'Migrations, the CLI data source and schema checks run as the schema owner, not in a unit of work.' },
  { path: /^shared\/observability\//, why: 'Reads the pool behind a data source to report its occupancy.' },
  { path: /^(shared\/after-commit\/after-commit\.service|users\/subscribers\/user\.subscriber)\.ts$/, why: 'Registers itself as a subscriber of the data source: configuration of the data source, not a read or a write.' },
  { path: /^shared\/scheduling\/exclusive-job\.ts$/, why: 'A session-level advisory lock between replicas needs a connection of its own, outside any unit of work.' },
  { path: /^app\.module\.ts$/, why: 'Configures the data source itself.' },
  { path: /^bi\/seeder\.module\.ts$/, why: 'A standalone script with its own data source.' },
];

const RULES = {
  injectRepository: /@InjectRepository\(/g,
  injectDataSource: /@InjectDataSource\(/g,
  dataSourceType: /:\s*DataSource\b(?!['"])/g,
  createQueryRunner: /\.createQueryRunner\(/g,
  forFeature: /TypeOrmModule\.forFeature\(/g,
  // The pool behind a repository or manager, reached to open a connection of one's own.
  managerConnection: /\.manager\.connection\b(?!\.getMetadata)/g,
};

const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else if (path.endsWith('.ts') && !path.endsWith('.spec.ts')) files.push(path);
  }
})(ROOT);

const found = {};
for (const file of files) {
  const rel = relative(ROOT, file).split('\\').join('/');
  if (PLATFORM.some((p) => p.path.test(rel))) continue;
  // Test support is never built into the API (`tsconfig.app.json`): the harness opens the pools a
  // suite runs against, and a module erases its own test records (F-43b). None of it is a way for
  // the application to reach the database.
  if (isTestSupport(rel)) continue;
  // Comments are prose: a rule named in one is not a use of it.
  const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const counts = {};
  for (const [rule, pattern] of Object.entries(RULES)) {
    const n = (text.match(pattern) ?? []).length;
    if (n) counts[rule] = n;
  }
  if (Object.keys(counts).length) found[rel] = counts;
}

const baseline = JSON.parse(readFileSync(BASELINE, 'utf8')).files;

if (process.argv.includes('--prune')) {
  const next = {};
  for (const [file, counts] of Object.entries(baseline)) {
    const now = found[file] ?? {};
    const kept = {};
    for (const [rule, n] of Object.entries(counts)) {
      const left = Math.min(n, now[rule] ?? 0);
      if (left) kept[rule] = left;
    }
    if (Object.keys(kept).length) next[file] = kept;
  }
  writeFileSync(BASELINE, JSON.stringify({ files: next }, null, 2) + '\n');
  console.log(`baseline pruned: ${Object.keys(baseline).length} → ${Object.keys(next).length} file(s)`);
  process.exit(0);
}

const problems = [];

// The tools: no baseline, nothing to migrate is left.
const toolFiles = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (name === 'node_modules') continue;
    if (statSync(path).isDirectory()) walk(path);
    else if (/\.(ts|mts|cts|mjs|js)$/.test(path)) toolFiles.push(path);
  }
})('tools');
for (const file of toolFiles) {
  if (file.split('\\').join('/') === 'tools/verify/data-access.mjs') continue;
  const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const n = (text.match(/\brunAsTenantJob\(/g) ?? []).length;
  if (n) problems.push(`${file}: runAsTenantJob ×${n} — act as the company with asCompany (tools/verify/support/as-company.ts), whose work gets the unit of work's manager`);
}

for (const [file, counts] of Object.entries(found)) {
  for (const [rule, n] of Object.entries(counts)) {
    const allowed = baseline[file]?.[rule] ?? 0;
    if (n > allowed) problems.push(`${file}: ${rule} ×${n} (allowed ${allowed}) — use TenantUnitOfWork (ADR-0041)`);
  }
}
for (const [file, counts] of Object.entries(baseline)) {
  for (const [rule, n] of Object.entries(counts)) {
    const now = found[file]?.[rule] ?? 0;
    if (now < n) problems.push(`${file}: ${rule} is down to ${now} from ${n} — lower the baseline (--prune): it only shrinks`);
  }
}

const total = (map) => Object.values(map).reduce((sum, c) => sum + Object.values(c).reduce((a, b) => a + b, 0), 0);
console.log(`data access: ${Object.keys(found).length} file(s) not yet on TenantUnitOfWork, ${total(found)} use(s).`);
for (const p of PLATFORM) console.log(`    platform: ${p.path.source} — ${p.why}`);
if (problems.length) {
  console.error(`\n✗ ${problems.length} problem(s):\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log('✓ No new direct data access.');
