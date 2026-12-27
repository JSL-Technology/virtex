#!/usr/bin/env node
/**
 * Every integration suite runs the code under test as the application role — or is on the list of
 * exceptions, which can only shrink (AUDIT-005).
 *
 * As the administrator, RLS does not exist: a suite that passes that way says nothing about whether
 * the application works with the role and the tenant context it has in production. The failures of
 * AUDIT-001/002/003 were all of that kind, and the suites were green.
 *
 * A suite "runs as the application" when it opens `openAppRoleHarness()` or a data source with
 * `asRole: APPLICATION_ROLE`. A suite whose subject is what only the owner of the schema does in
 * production — a migration, the offboarding delete, a guard for paths RLS does not cover — says so
 * in the file, with its reason:
 *
 *     // AUDIT-005: administrator by design — <why the application role is not the subject>
 *
 * Those are listed on every run, so the reasons stay in view. The baseline (`app-role-suites.baseline.json`) lists the ones that do
 * not yet. This fails when:
 *   - a suite with a database is neither migrated nor on the list (a new suite starts migrated);
 *   - a suite on the list is migrated or gone (take it off: the list only shrinks);
 *   - a suite opens the harness and never closes it (its pools stay open and jest has to kill the
 *     worker, which hides the next leak);
 *   - a suite writes a company's identifier itself (F-30). A company's identifier is unique in its
 *     market (`UQ_organizations_tax_id_country`): two suites that wrote the same one could not run at
 *     once, and a run cut off before its clean-up broke the next. A suite takes one of its own,
 *     drawn, from `common/database/testing/test-taxpayer.ts`, the only writer. A suite on a database
 *     of its own (`openMigrationProbe`) shares it with nobody, and may;
 *   - a suite creates a company itself rather than through `createTestOrganization` (F-31). The
 *     factory is what knows what a company must have: six suites that wrote their own row stopped
 *     at their first statement once the country became required (L-9), and the rows a suite wrote
 *     itself were the ones it forgot to delete. A suite whose subject is the INSERT itself — what the
 *     database does when a row arrives — says so in the file, with its reason, and is listed:
 *
 *         // F-31: inserts companies itself — <what the INSERT under test is>
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = 'apps/backend/api/src/app';
const BASELINE = 'tools/verify/app-role-suites.baseline.json';
const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else if (path.endsWith('.spec.ts')) files.push(path);
  }
})(ROOT);

const dbSuites = files.filter((f) => /describeWithDb|DB_AVAILABLE/.test(readFileSync(f, 'utf8')));
const migrated = new Set(
  dbSuites.filter((f) => /openAppRoleHarness\(|asRole:\s*APPLICATION_ROLE/.test(readFileSync(f, 'utf8'))),
);
const DECLARED = /\/\/ AUDIT-005: administrator by design — (.{30,})/;
const declared = new Map(
  dbSuites
    .filter((f) => !migrated.has(f))
    .map((f) => [f, DECLARED.exec(readFileSync(f, 'utf8'))?.[1]])
    .filter(([, reason]) => reason),
);
const baseline = new Set(JSON.parse(readFileSync(BASELINE, 'utf8')).exceptions);
const rel = (f) => relative(ROOT, f);

const problems = [];
for (const f of dbSuites) {
  if (!migrated.has(f) && !declared.has(f) && !baseline.has(rel(f))) problems.push(`new suite not running as the application role: ${rel(f)}`);
}
for (const f of migrated) {
  const text = readFileSync(f, 'utf8');
  if (/openAppRoleHarness\(/.test(text) && !/\.close\(\)/.test(text)) problems.push(`opens the harness and never closes it: ${rel(f)}`);
}
// A value for `organizations.tax_id`: in SQL (`UPDATE … SET tax_id = …`, `INSERT INTO organizations
// (… tax_id …)`) or through the entity (`getRepository(Organization).save/create/update/insert({ taxId })`).
// Clearing it (`= NULL`, `taxId: null`) is a company without one, which a suite may need.
const WRITES_IDENTIFIER = [
  /\bUPDATE\s+"?organizations"?\s+SET\b[^;`]*?"?tax_id"?\s*=\s*(?!NULL\b)/i,
  /\bINSERT\s+INTO\s+"?organizations"?\s*\([^)]*"?tax_id"?/i,
  /getRepository\(Organization\)\s*\.\s*(?:update|save|insert|create)\((?:(?!\);)[\s\S])*?\btaxId\b(?!\s*:\s*null\b)/,
];
// A company row written by the suite: in SQL, through the entity's repository or a manager, or a
// query builder. Updating a company the factory created is not this: it is a fact the test sets.
const CREATES_COMPANY = [
  /\bINSERT\s+INTO\s+(?:"?public"?\.)?"?organizations"?\s*\(/i,
  /getRepository\(\s*(?:Organization|'Organization')\s*\)\s*\.\s*(?:save|insert)\(/,
  /\.(?:save|insert)\(\s*(?:Organization|'Organization')\s*,/,
  /\.create\(\s*(?:Organization|'Organization')\s*,/,
  /\.into\(\s*(?:Organization|'organizations'|"organizations")\s*[,)]/,
];
const insertsCompanies = new Map();
for (const f of dbSuites) {
  const raw = readFileSync(f, 'utf8');
  const text = raw.replace(/^\s*\/\/.*$/gm, '');
  const probe = /openMigrationProbe\(/.test(text);
  if (!probe && WRITES_IDENTIFIER.some((pattern) => pattern.test(text))) {
    problems.push(`writes a company's identifier itself (draw one with common/database/testing/test-taxpayer.ts): ${rel(f)}`);
  }
  if (probe || !CREATES_COMPANY.some((pattern) => pattern.test(text))) continue;
  const reason = raw.match(/\/\/\s*F-31: inserts companies itself — (.+)$/m)?.[1]?.trim();
  if (reason) insertsCompanies.set(f, reason);
  else problems.push(`creates a company itself (use createTestOrganization, or declare why the INSERT is the subject): ${rel(f)}`);
}
const present = new Set(dbSuites.map(rel));
for (const entry of baseline) {
  if (!present.has(entry)) problems.push(`on the list but no longer a database suite (remove it): ${entry}`);
  else if (declared.has(join(ROOT, entry))) problems.push(`declared administrator by design but still on the list (remove it): ${entry}`);
  else if (migrated.has(join(ROOT, entry))) problems.push(`migrated but still on the list (remove it): ${entry}`);
}

if (problems.length) {
  console.error('✗ app-role-suites:\n');
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log(
  `✓ app-role-suites: ${migrated.size} of ${dbSuites.length} database suites run as the application role; ` +
    `${declared.size} administrator by design; ${baseline.size} on the list of exceptions.`,
);
for (const [f, reason] of declared) console.log(`    administrator by design: ${rel(f)} — ${reason}`);
for (const [f, reason] of insertsCompanies) console.log(`    inserts companies itself: ${rel(f)} — ${reason}`);
