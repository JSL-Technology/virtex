#!/usr/bin/env node
/**
 * A company's facts are read through the organizations contracts, not with SQL of one's own — or
 * the site is on the list of exceptions, which can only shrink (L-9b, F-29).
 *
 * ## Why this exists
 *
 * The facts every module needs about the company it works for — its market, its legal identity,
 * its clock, its books' language — have one reader each in `organizations/contracts/`:
 * `companyCountryOf`, `organizationFiscalIdentity`, `organizationToday`, `organizationMarket`,
 * `organizationBooksLanguage`… Each says what the database guarantees (`country` is NOT NULL with
 * `FK_organizations_country`) and refuses an id that is no company.
 *
 * A module that read the row itself also decided, by itself, what an absent fact meant, and those
 * decisions drifted apart:
 *
 *   - `vendor-bills-data-transfer.provider.ts` read `organizations."base_currency"`, a column that
 *     does not exist: the vendor bills template failed for every company.
 *   - `dashboard-charts.service.ts` took the company's day as
 *     `now() AT TIME ZONE COALESCE(NULLIF(o."timezone", ''), 'UTC')`, while `organizationToday`
 *     reads `'UTC'` as «no zone chosen, the market's»: 307 Dominican companies in the test database
 *     saw «today» start at 8 p.m. the day before.
 *   - `sellable-product.contract.ts` joined the row for its country and compared the rates in
 *     force with `CURRENT_DATE`, the database server's day.
 *
 * The Organization entity is already behind the private-import rule of `verify:boundaries`; raw
 * SQL was the way around it. This refuses it.
 *
 * ## What it checks
 *
 * A non-test TypeScript file under `apps/backend/api/src/app` whose string literals read the
 * `organizations` table (`FROM organizations`, `JOIN "organizations"`), outside the module that owns
 * it (`identidad` in `module-boundaries.config.mjs`) and outside migrations. Comments are prose and
 * do not count.
 *
 * The baseline (`company-facts.baseline.json`) counts, per file, the reads left and what each is
 * waiting for. This fails when a file goes over its count or a new file appears, and when a file
 * comes in UNDER its count: lower the baseline in the same change (`--prune` does it).
 *
 *   node tools/verify/company-facts.mjs           check
 *   node tools/verify/company-facts.mjs --prune   lower the baseline to what is left (never raises it)
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { MODULE_OF_FOLDER } from './module-boundaries.config.mjs';

const ROOT = 'apps/backend/api/src/app';
const BASELINE = 'tools/verify/company-facts.baseline.json';
const TABLE = 'organizations';
const OWNER = 'identidad';

if (MODULE_OF_FOLDER[TABLE] !== OWNER) {
  console.error(
    `✗ module-boundaries.config.mjs no longer places organizations/ in ${OWNER}: say here who owns the company row.`,
  );
  process.exit(1);
}

/** The file's string literals and templates: raw SQL lives there and nowhere else. */
const STRINGS = /`(?:[^`\\]|\\.)*`|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g;
const READ = new RegExp(
  String.raw`\b(?:FROM|JOIN)\s+(?:ONLY\s+)?(?:"?public"?\.)?"?${TABLE}"?(?![\w.])`,
  'gi',
);

const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else if (path.endsWith('.ts') && !path.endsWith('.spec.ts'))
      files.push(path);
  }
})(ROOT);

const found = {};
for (const file of files) {
  const rel = relative(ROOT, file).split('\\').join('/');
  if (MODULE_OF_FOLDER[rel.split('/')[0]] === OWNER) continue;
  // Migrations are the schema's, not a module's; the test harness builds the companies it uses.
  if (
    /(^|\/)migrations\//.test(rel) ||
    /(^|\/)testing\//.test(rel) ||
    /\.testing\.ts$/.test(rel)
  )
    continue;
  const source = readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
  let reads = 0;
  for (const literal of source.matchAll(STRINGS))
    reads += (literal[0].match(READ) ?? []).length;
  if (reads) found[rel] = reads;
}

const baseline = JSON.parse(readFileSync(BASELINE, 'utf8')).files;

if (process.argv.includes('--prune')) {
  const next = {};
  for (const [file, entry] of Object.entries(baseline)) {
    const left = Math.min(entry.reads, found[file] ?? 0);
    if (left) next[file] = { ...entry, reads: left };
  }
  writeFileSync(BASELINE, `${JSON.stringify({ files: next }, null, 2)}\n`);
  console.log(
    `baseline pruned: ${Object.keys(baseline).length} → ${Object.keys(next).length} file(s)`,
  );
  process.exit(0);
}

const problems = [];
for (const [file, reads] of Object.entries(found)) {
  const allowed = baseline[file]?.reads ?? 0;
  if (reads > allowed) {
    problems.push(
      `${file}: reads the company row ×${reads} (allowed ${allowed}) — use the organizations contracts (organizations/contracts/*)`,
    );
  }
}
for (const [file, entry] of Object.entries(baseline)) {
  if (!entry.waitsFor)
    problems.push(
      `${file}: the baseline entry says nothing of what it waits for`,
    );
  const now = found[file] ?? 0;
  if (now < entry.reads)
    problems.push(
      `${file}: down to ${now} from ${entry.reads} — lower the baseline (--prune): it only shrinks`,
    );
}

const total = Object.values(found).reduce((a, b) => a + b, 0);
console.log(
  `company facts: ${Object.keys(found).length} file(s) outside ${OWNER} still read the company row, ${total} read(s).`,
);
if (problems.length) {
  console.error(
    `\n✗ ${problems.length} problem(s):\n  ${problems.join('\n  ')}`,
  );
  process.exit(1);
}
console.log(
  '✓ Every other read of a company goes through the organizations contracts.',
);
