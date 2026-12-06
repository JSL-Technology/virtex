#!/usr/bin/env node
/**
 * Fail CI when any package locked in the monorepo carries a known vulnerability that is neither
 * fixed nor accepted.
 *
 *     npm run verify:dependency-advisories
 *
 * Every lockfile of the repository is judged. tools/supply-chain/lockfiles.cjs lists them with the
 * gate that reads each one, and a tracked lockfile it does not list fails here:
 *
 *   - package-lock.json: every copy, whatever installs it (the API, the web clients, the build and
 *     the development tools). npm answers per copy (`npm query ':vuln' --package-lock-only`): it
 *     checks each copy's own version against each advisory's range and lists what loads the copy,
 *     so an advisory against glob 13 is never charged to a glob 7, and a vulnerable package many
 *     levels down is seen even when everything between it and the root is clean. Those are the two
 *     blind spots of `npm audit`'s per-name report (npm-inventory.cjs).
 *   - apps/ai-engine/requirements.lock: every package pinned into the AI engine's image, against
 *     OSV, which evaluates PEP 440 ranges (pypi-inventory.cjs, osv-client.cjs).
 *   - apps/desktop/package-lock.json, what the desktop installer ships, admits no advisory at all;
 *     tools/desktop/audit-gate.mjs enforces that.
 *
 * An advisory passes only when tools/supply-chain/accepted-advisories.json accepts it:
 *
 *   - A critical is never accepted, and neither is an advisory with no severity rating or a
 *     malicious-package report: what cannot be shown to be less counts as critical.
 *   - An acceptance names the ecosystem, the package and its advisories (GHSA; PYSEC for PyPI),
 *     the highest severity it covers, the VEX justification it claims, the reason, what blocks the
 *     fix, and a review date at most 180 days ahead, or 90 for a high.
 *   - It names every consumer: every package whose dependency resolves to a covered copy, with
 *     whether that consumer installs at runtime and how it uses the package. A consumer it does not
 *     name fails, and so does one it accepted for development that now installs at runtime: the
 *     reason was written for the consumers it names, and does not stretch to new ones.
 *   - An expired acceptance fails, and so does an advisory re-scored above the accepted severity.
 *
 * Acceptances, advisories and consumers that no longer match anything are reported, so that they
 * can be removed before they accept something unreviewed.
 *
 * The rules live in advisory-policy.cjs, tested without a network (advisory-policy.test.cjs,
 * supply-chain-inventory.test.cjs). Advisories come from the npm registry and from OSV; when either
 * cannot answer, this script fails rather than passing.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SELF = 'tools/supply-chain/advisory-gate.mjs';
const { BASELINE, judgeAdvisories } = require('./advisory-policy.cjs');
const { LOCKFILES, lockfileProblems } = require('./lockfiles.cjs');
const { npmCopies } = require('./npm-inventory.cjs');
const { parseRequirementsLock, pypiCopies } = require('./pypi-inventory.cjs');
const { fetchRecords, queryPyPI } = require('./osv-client.cjs');

const MAX_BUFFER = 256 * 1024 * 1024;
const readText = (file) => readFileSync(join(ROOT, file), 'utf8');
const firstLine = (error) => String(error.message).split('\n')[0];
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const fail = (messages) => {
  for (const message of messages) console.error(`✗ ${message}`);
  process.exit(1);
};

// ── Every lockfile has a gate ───────────────────────────────────────────────────────────────────
let tracked;
try {
  tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: MAX_BUFFER }).split('\0').filter(Boolean);
} catch (error) {
  fail([`could not list the repository's files (${firstLine(error)})`]);
}
const coverage = lockfileProblems(tracked);
if (coverage.length > 0) fail(coverage);

// ── The vulnerable copies of each lockfile judged here ─────────────────────────────────────────
async function npmLockfile(lockfile) {
  let vulnerable;
  try {
    // npm reads the lockfile next to the package.json of its working directory.
    const out = execFileSync('npm', ['query', ':vuln', '--package-lock-only'], {
      cwd: join(ROOT, dirname(lockfile.file)),
      encoding: 'utf8',
      maxBuffer: MAX_BUFFER,
    });
    vulnerable = JSON.parse(out);
  } catch (error) {
    fail([`could not read the advisories of ${lockfile.file} from the npm registry (${firstLine(error)})`]);
  }
  return { copies: npmCopies(vulnerable, JSON.parse(readText(lockfile.file)).packages) };
}

async function pypiLockfile(lockfile) {
  const lock = parseRequirementsLock(readText(lockfile.file), lockfile.file);
  if (lock.problems.length > 0) fail(lock.problems);
  let recordsByPackage;
  try {
    const ids = await queryPyPI(lock.packages);
    const records = await fetchRecords(ids.flat());
    recordsByPackage = new Map(lock.packages.map((pkg, index) => [pkg.name, ids[index].map((id) => records.get(id))]));
  } catch (error) {
    fail([`could not read the advisories of ${lockfile.file} from OSV (${firstLine(error)})`]);
  }
  return { copies: pypiCopies(lock, lockfile, recordsByPackage), pinned: lock.packages.length };
}

const ADAPTERS = { npm: npmLockfile, PyPI: pypiLockfile };
const results = [];
for (const lockfile of LOCKFILES.filter((entry) => entry.judgedBy === SELF)) {
  const adapter = ADAPTERS[lockfile.ecosystem];
  if (!adapter) fail([`${lockfile.file}: no adapter reads the ${lockfile.ecosystem} ecosystem`]);
  results.push({ lockfile, ...(await adapter(lockfile)) });
}

// ── Judged together, against one baseline ──────────────────────────────────────────────────────
const { failures, notes } = judgeAdvisories({
  acceptedAdvisories: JSON.parse(readText(BASELINE)).acceptedAdvisories,
  copies: results.flatMap((result) => result.copies),
});
for (const note of notes) console.log(`· ${note}`);
if (failures.length > 0) fail(failures);

const parts = results.map(({ lockfile, copies, pinned }) => {
  const scope = pinned === undefined ? lockfile.file : `${lockfile.file} (${plural(pinned, 'pinned package', 'pinned packages')})`;
  if (copies.length === 0) return `${scope}: no known advisory`;
  const unit = lockfile.ecosystem === 'npm' ? ['vulnerable copy', 'vulnerable copies'] : ['vulnerable package', 'vulnerable packages'];
  const findings = copies.reduce((sum, copy) => sum + copy.advisories.length, 0);
  const distinct = new Set(copies.flatMap((copy) => copy.advisories.map((advisory) => advisory.id))).size;
  const perCopy = findings === distinct ? '' : ` (${plural(findings, 'finding', 'findings')} counted per copy)`;
  return `${scope}: ${plural(copies.length, ...unit)}, ${plural(distinct, 'advisory', 'advisories')}${perCopy}`;
});
const anything = results.some((result) => result.copies.length > 0);
console.log(`✓ dependency advisories: ${parts.join('; ')}${anything ? `; every one accepted in ${BASELINE}, no critical` : ''}`);
