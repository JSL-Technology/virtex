#!/usr/bin/env node
/**
 * Fail CI when any package in the monorepo's locked tree carries a known vulnerability that is
 * neither fixed nor accepted.
 *
 *     node tools/supply-chain/advisory-gate.mjs
 *
 * Every copy in package-lock.json is judged, whatever installs it: the API, the clients, the
 * build and the development tools. npm answers per copy: `npm query ':vuln' --package-lock-only`
 * checks each copy's own version against each advisory's range, and lists the packages whose
 * dependency edges resolve to it. So an advisory against glob 13 is never charged to a glob 7, and
 * a vulnerable package many levels down is seen even when every dependent between it and the root
 * has no advisory of its own. Those are the two blind spots of `npm audit`'s per-name report.
 *
 * An advisory passes only when tools/supply-chain/accepted-advisories.json accepts it:
 *
 *   - A critical is never accepted.
 *   - An acceptance names the package and its advisories (GHSA), the highest severity it covers,
 *     the VEX justification it claims, the reason, what blocks the fix, and a review date at most
 *     180 days ahead, or 90 for a high.
 *   - It names every consumer: every package whose dependency resolves to a covered copy, with
 *     whether that consumer installs at runtime (`npm ci --omit=dev` installs it) or only for
 *     development, and how it uses the package. A consumer it does not name fails, and so does a
 *     consumer it accepted for development that now installs at runtime: the reason was written
 *     for the consumers it names, and does not stretch to new ones.
 *   - An expired acceptance fails, and so does an advisory re-scored above the accepted severity.
 *
 * Acceptances, advisories and consumers that no longer match anything are reported, so that they
 * can be removed before they accept something unreviewed.
 *
 * The desktop installer's own tree (apps/desktop/package-lock.json) and Electron admit no
 * advisory at all; tools/desktop/audit-gate.mjs enforces that.
 *
 * The rules live in advisory-policy.cjs, tested without a registry (advisory-policy.test.cjs).
 * Advisories come from the registry; with no network this script fails rather than passing.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { BASELINE, advisoriesOf, advisoryId, judgeAdvisories } = require('./advisory-policy.cjs');

const readJson = (file) => JSON.parse(readFileSync(join(ROOT, file), 'utf8'));
const firstLine = (error) => error.message.split('\n')[0];

let vulnerable;
try {
  const out = execFileSync('npm', ['query', ':vuln', '--package-lock-only'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  vulnerable = JSON.parse(out);
} catch (error) {
  console.error(`✗ could not read the advisories of the locked tree (${firstLine(error)})`);
  process.exit(1);
}

const { failures, notes } = judgeAdvisories({
  acceptedAdvisories: readJson(BASELINE).acceptedAdvisories,
  vulnerable,
  lockPackages: readJson('package-lock.json').packages,
});

for (const note of notes) console.log(`· ${note}`);
if (failures.length) {
  for (const failure of failures) console.error(`✗ ${failure}`);
  process.exit(1);
}
if (vulnerable.length === 0) {
  console.log('✓ dependency advisories: no copy in package-lock.json has a known advisory');
  process.exit(0);
}
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const findings = vulnerable.reduce((sum, copy) => sum + advisoriesOf(copy).length, 0);
const distinct = new Set(vulnerable.flatMap((copy) => advisoriesOf(copy).map(advisoryId))).size;
console.log(
  `✓ dependency advisories: ${plural(vulnerable.length, 'vulnerable copy', 'vulnerable copies')} in package-lock.json, ` +
    `${plural(distinct, 'advisory', 'advisories')} (${plural(findings, 'finding', 'findings')} counted per copy), ` +
    `every one accepted in ${BASELINE}; no critical`,
);
