'use strict';
// The monorepo's advisory policy (advisory-policy.cjs), judged on fixtures, so that every rule is
// exercised without a registry or an advisory database. npm copies are built the way the gate builds
// them, from fixtures shaped like `npm query` output and package-lock.json (npm-inventory.cjs);
// PyPI copies are written as pypi-inventory.cjs hands them over. The gate that feeds the policy
// real answers is advisory-gate.mjs; the last tests check the real baseline against the lockfiles.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  BASELINE,
  ECOSYSTEMS,
  JUSTIFICATIONS,
  REVIEW_HORIZON_DAYS,
  ROOT_CONSUMER,
  acceptanceProblems,
  judgeAdvisories,
} = require('./advisory-policy.cjs');
const { LOCKFILES } = require('./lockfiles.cjs');
const { npmCopies } = require('./npm-inventory.cjs');
const { parseRequirementsLock } = require('./pypi-inventory.cjs');

const ROOT = path.join(__dirname, '..', '..');
const NOW = Date.parse('2026-12-06T12:00:00Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const dayFromNow = (days) => new Date(NOW + days * DAY_MS).toISOString().slice(0, 10);

// ── npm fixtures ────────────────────────────────────────────────────────────────────────────────
const advisory = (ghsa, severity) => ({ id: 1, url: `https://github.com/advisories/${ghsa}`, title: ghsa, severity });
const copy = (name, version, location, from, ...advisories) => ({ name, version, location, from, queryContext: { advisories } });

// The root ships @fastify/static and develops with jest-config and @electron/asar. @fastify/static
// and jest-config share the hoisted glob 13; @electron/asar has a glob 7 of its own.
const LOCK = {
  '': { name: 'virtex', dependencies: { '@fastify/static': '^10.1.5' }, devDependencies: { 'jest-config': '^30.5.2', glob: '^13.0.0' } },
  'node_modules/@fastify/static': { version: '10.1.5' },
  'node_modules/jest-config': { version: '30.5.2', dev: true },
  'node_modules/@electron/asar': { version: '3.4.1', dev: true },
  'node_modules/@electron/asar/node_modules/glob': { version: '7.2.3', dev: true },
  'node_modules/glob': { version: '13.0.6' },
};
const GLOB_13 = 'node_modules/glob';
const GLOB_7 = 'node_modules/@electron/asar/node_modules/glob';
const IGNORE_BYPASS = advisory('GHSA-c6wh-w8c3-cv3g', 'moderate');
const SIGNAL_BYPASS = advisory('GHSA-3g3m-2fjr-6pw4', 'moderate');

const glob13 = (...advisories) => copy('glob', '13.0.6', GLOB_13, ['node_modules/@fastify/static', 'node_modules/jest-config'], ...advisories);
const glob7 = (...advisories) => copy('glob', '7.2.3', GLOB_7, ['node_modules/@electron/asar'], ...advisories);

const acceptance = (overrides = {}) => ({
  ecosystem: 'npm',
  package: 'glob',
  severity: 'moderate',
  advisories: ['GHSA-c6wh-w8c3-cv3g'],
  justification: 'vulnerable_code_not_in_execute_path',
  reason: 'every consumer globs without an ignore option',
  blockedBy: 'no consumer admits the fixed major',
  consumers: {
    '@fastify/static': { install: 'runtime', use: 'globs its root once at startup, with no ignore option' },
    'jest-config': { install: 'development', use: 'globs the projects of our jest configuration' },
    '@electron/asar': { install: 'development', use: 'globs with its caller options, which carry no ignore option' },
  },
  reviewBy: dayFromNow(30),
  ...overrides,
});
const withConsumers = (changes) => {
  const consumers = { ...acceptance().consumers, ...changes };
  for (const [name, value] of Object.entries(changes)) if (value === undefined) delete consumers[name];
  return acceptance({ consumers });
};

// ── PyPI fixtures: semver, pinned in the AI engine's lock, loaded by bullmq ─────────────────────
const ENGINE_LOCK = 'apps/ai-engine/requirements.lock';
const REDOS = { id: 'GHSA-3qgw-g8j9-rcg4', severity: 'high', title: 'ReDoS', url: 'https://github.com/advisories/GHSA-3qgw-g8j9-rcg4' };
const pypiSemver = (advisories, consumers = [{ name: 'bullmq', location: ENGINE_LOCK, install: 'runtime' }]) => ({
  ecosystem: 'PyPI',
  name: 'semver',
  version: '3.1.0',
  location: ENGINE_LOCK,
  consumers,
  advisories,
});
const semverAcceptance = (overrides = {}) => ({
  ecosystem: 'PyPI',
  package: 'semver',
  severity: 'high',
  advisories: ['GHSA-3qgw-g8j9-rcg4'],
  justification: 'vulnerable_code_not_in_execute_path',
  reason: 'nothing here bumps a version',
  blockedBy: 'bullmq requires semver==3.1.0 exactly',
  consumers: { bullmq: { install: 'runtime', use: "parses and compares the Redis server's version" } },
  reviewBy: dayFromNow(30),
  ...overrides,
});

const judge = ({ accepted = [], vulnerable = [], pypi = [] }) =>
  judgeAdvisories({ acceptedAdvisories: accepted, copies: [...npmCopies(vulnerable, LOCK), ...pypi], now: NOW });

// ── The rules ───────────────────────────────────────────────────────────────────────────────────
test('an advisory nobody accepted fails; an accepted one passes and says until when, on how many copies, and where they install', () => {
  assert.deepEqual(judge({ vulnerable: [glob7(IGNORE_BYPASS)] }).failures, [
    `glob@7.2.3 (${GLOB_7}): moderate GHSA-c6wh-w8c3-cv3g is not accepted in ${BASELINE}`,
  ]);

  const verdict = judge({ accepted: [acceptance()], vulnerable: [glob13(IGNORE_BYPASS), glob7(IGNORE_BYPASS)] });
  assert.deepEqual(verdict.failures, []);
  assert.deepEqual(verdict.notes, [
    `npm glob: GHSA-c6wh-w8c3-cv3g (moderate) accepted until ${dayFromNow(30)}, 2 copies, installed in production`,
  ]);
});

test("an advisory is charged to the copy it covers, with that copy's consumers only", () => {
  // glob 13 carries an advisory glob 7 does not: @electron/asar, which loads glob 7, need not be named.
  const signal = acceptance({
    advisories: ['GHSA-3g3m-2fjr-6pw4'],
    consumers: { '@fastify/static': acceptance().consumers['@fastify/static'], 'jest-config': acceptance().consumers['jest-config'] },
  });
  const verdict = judge({ accepted: [signal], vulnerable: [glob13(SIGNAL_BYPASS), glob7()] });
  assert.deepEqual(verdict.failures, []);
});

test('a consumer the acceptance does not name fails: its reason was written for the consumers it names', () => {
  const verdict = judge({ accepted: [withConsumers({ 'jest-config': undefined })], vulnerable: [glob13(IGNORE_BYPASS)] });
  assert.deepEqual(verdict.failures, [
    'glob@13.0.6 (node_modules/glob) is loaded by jest-config (node_modules/jest-config, development), which the acceptance for npm glob (GHSA-c6wh-w8c3-cv3g) does not cover: review it',
  ]);
});

test('a consumer accepted for development that now installs in production fails', () => {
  const devOnly = withConsumers({ '@fastify/static': { install: 'development', use: 'was a build tool' } });
  const { failures } = judge({ accepted: [devOnly], vulnerable: [glob13(IGNORE_BYPASS)] });
  assert.deepEqual(failures, [
    'glob@13.0.6 (node_modules/glob) is loaded by @fastify/static (node_modules/@fastify/static), which now installs in production; the acceptance for npm glob (GHSA-c6wh-w8c3-cv3g) covers it for development only: review it',
  ]);
});

test('a consumer accepted at runtime that now installs for development only is reported, not failed', () => {
  const runtime = withConsumers({ 'jest-config': { install: 'runtime', use: 'globs the projects of our jest configuration' } });
  const verdict = judge({ accepted: [runtime], vulnerable: [glob13(IGNORE_BYPASS)] });
  assert.deepEqual(verdict.failures, []);
  assert.ok(
    verdict.notes.includes('the acceptance for npm glob (GHSA-c6wh-w8c3-cv3g) says jest-config installs at runtime; it now installs for development only'),
    verdict.notes.join('\n'),
  );
});

test('a critical fails even when someone listed it as accepted', () => {
  const listed = acceptance({
    package: 'cross-spawn',
    severity: 'critical',
    advisories: ['GHSA-3xgq-45jj-v275'],
    consumers: { 'builder-util': { install: 'development', use: 'spawns' } },
  });
  const crossSpawn = copy('cross-spawn', '7.0.6', 'node_modules/cross-spawn', ['node_modules/builder-util'], advisory('GHSA-3xgq-45jj-v275', 'critical'));
  const { failures } = judge({ accepted: [listed], vulnerable: [crossSpawn] });
  assert.ok(failures.some((f) => f.includes('covers "critical"')), failures.join('\n'));
  assert.ok(
    failures.includes(
      'cross-spawn@7.0.6 (node_modules/cross-spawn): critical GHSA-3xgq-45jj-v275 is critical, and a critical is never accepted: update or replace the package',
    ),
    failures.join('\n'),
  );
});

test('an advisory nobody has rated counts as a critical, whether or not it is listed as accepted', () => {
  const unrated = { id: 'PYSEC-2026-7', severity: null, title: 'Path traversal', url: 'https://osv.dev/vulnerability/PYSEC-2026-7' };
  const unratedFailure = `semver@3.1.0 (${ENGINE_LOCK}): unrated PYSEC-2026-7 has no known severity, so it counts as critical, and a critical is never accepted: update or replace the package`;
  assert.deepEqual(judge({ pypi: [pypiSemver([unrated])] }).failures, [unratedFailure]);
  const verdict = judge({ accepted: [semverAcceptance({ advisories: ['PYSEC-2026-7'] })], pypi: [pypiSemver([unrated])] });
  assert.deepEqual(verdict.failures, [unratedFailure]);
});

test('an acceptance covers the package it names, and no other', () => {
  const { failures } = judge({ accepted: [acceptance({ package: 'minimatch' })], vulnerable: [glob7(IGNORE_BYPASS)] });
  assert.deepEqual(failures, [`glob@7.2.3 (${GLOB_7}): moderate GHSA-c6wh-w8c3-cv3g is accepted for minimatch, not for glob`]);
});

test('an advisory re-scored above what was accepted fails until it is reviewed', () => {
  const { failures } = judge({ accepted: [acceptance()], vulnerable: [glob7(advisory('GHSA-c6wh-w8c3-cv3g', 'high'))] });
  assert.deepEqual(failures, [`glob@7.2.3 (${GLOB_7}): high GHSA-c6wh-w8c3-cv3g was accepted as moderate and is now high: review it`]);
});

test('an expired acceptance fails', () => {
  const { failures } = judge({ accepted: [acceptance({ reviewBy: dayFromNow(-1) })], vulnerable: [glob7(IGNORE_BYPASS)] });
  assert.deepEqual(failures, [`glob@7.2.3 (${GLOB_7}): moderate GHSA-c6wh-w8c3-cv3g acceptance expired on ${dayFromNow(-1)}: review it`]);
});

test('a PyPI copy is judged by the same rules: accepted for the consumers it names, until a date', () => {
  assert.deepEqual(judge({ pypi: [pypiSemver([REDOS])] }).failures, [
    `semver@3.1.0 (${ENGINE_LOCK}): high GHSA-3qgw-g8j9-rcg4 is not accepted in ${BASELINE}`,
  ]);

  const verdict = judge({ accepted: [semverAcceptance()], pypi: [pypiSemver([REDOS])] });
  assert.deepEqual(verdict.failures, []);
  assert.deepEqual(verdict.notes, [`PyPI semver: GHSA-3qgw-g8j9-rcg4 (high) accepted until ${dayFromNow(30)}, 1 copy, installed in production`]);

  // The engine itself starts importing semver: the acceptance was not written for that.
  const direct = { name: ROOT_CONSUMER, location: 'apps/ai-engine/pyproject.toml', install: 'runtime' };
  const { failures } = judge({ accepted: [semverAcceptance()], pypi: [pypiSemver([REDOS], [...pypiSemver([]).consumers, direct])] });
  assert.deepEqual(failures, [
    `semver@3.1.0 (${ENGINE_LOCK}) is loaded by (root) (apps/ai-engine/pyproject.toml, runtime), which the acceptance for PyPI semver (GHSA-3qgw-g8j9-rcg4) does not cover: review it`,
  ]);
});

test('an acceptance covers one ecosystem: npm semver is not PyPI semver, even under the same advisory', () => {
  const npmSemver = acceptance({
    package: 'semver',
    severity: 'high',
    advisories: ['GHSA-3qgw-g8j9-rcg4'],
    consumers: { 'node-gyp': { install: 'development', use: 'compares versions' } },
  });
  const { failures, notes } = judge({ accepted: [npmSemver], pypi: [pypiSemver([REDOS])] });
  assert.deepEqual(failures, [`semver@3.1.0 (${ENGINE_LOCK}): high GHSA-3qgw-g8j9-rcg4 is not accepted in ${BASELINE}`]);
  assert.ok(notes.includes(`GHSA-3qgw-g8j9-rcg4 (npm semver) no longer covers any copy: remove it from ${BASELINE}`), notes.join('\n'));

  // Both, each with its own reason: neither is "accepted twice".
  const both = judge({ accepted: [npmSemver, semverAcceptance()], pypi: [pypiSemver([REDOS])] });
  assert.deepEqual(both.failures, []);
});

test('every acceptance says what blocks the fix; a high is accepted for at most 90 days, anything else for 180', () => {
  assert.deepEqual(acceptanceProblems(acceptance({ blockedBy: ' ' }), NOW), ['acceptance for npm glob must say what blocks the fix (blockedBy)']);

  const high = acceptance({ package: 'tar', severity: 'high', advisories: ['GHSA-25mm-r35j-6hgm'] });
  assert.equal(REVIEW_HORIZON_DAYS.high, 90);
  assert.deepEqual(acceptanceProblems({ ...high, reviewBy: dayFromNow(90) }, NOW), []);
  assert.deepEqual(acceptanceProblems({ ...high, reviewBy: dayFromNow(91) }, NOW), [
    `acceptance for npm tar is reviewed on ${dayFromNow(91)}, beyond the 90 days a high may be accepted for (${dayFromNow(90)})`,
  ]);

  assert.deepEqual(acceptanceProblems(acceptance({ reviewBy: dayFromNow(180) }), NOW), []);
  assert.deepEqual(acceptanceProblems(acceptance({ reviewBy: dayFromNow(181) }), NOW), [
    `acceptance for npm glob is reviewed on ${dayFromNow(181)}, beyond the 180 days a moderate may be accepted for (${dayFromNow(180)})`,
  ]);
});

test('an acceptance names its ecosystem, its package, real advisories, a VEX justification, a reason, its consumers and a real date', () => {
  const problems = acceptanceProblems({ severity: 'moderate', advisories: ['CVE-2026-0001'], reviewBy: '2027-02-30', scope: 'build-time only' }, NOW);
  assert.deepEqual(problems, [
    'acceptance for (no package) has an unknown field "scope"',
    `acceptance for (no package) must name its ecosystem, one of: ${ECOSYSTEMS.join(', ')}`,
    'acceptance for (no package) names no package',
    'acceptance for (no package) lists "CVE-2026-0001", which is not a GHSA identifier',
    `acceptance for (no package) must state its justification, one of: ${JUSTIFICATIONS.join(', ')}`,
    'acceptance for (no package) gives no reason',
    'acceptance for (no package) must say what blocks the fix (blockedBy)',
    'acceptance for (no package) names no consumers',
    'acceptance for (no package) has no review date',
  ]);
  assert.ok(JUSTIFICATIONS.includes('vulnerable_code_not_in_execute_path'));
  assert.deepEqual(acceptanceProblems(acceptance({ ecosystem: 'pip' }), NOW), [
    `acceptance for glob must name its ecosystem, one of: ${ECOSYSTEMS.join(', ')}`,
  ]);
  assert.deepEqual(acceptanceProblems(acceptance({ advisories: [] }), NOW), ['acceptance for npm glob lists no advisories']);
  assert.deepEqual(acceptanceProblems(acceptance({ advisories: ['GHSA-c6wh-w8c3-cv3g', 'GHSA-c6wh-w8c3-cv3g'] }), NOW), [
    'acceptance for npm glob lists GHSA-c6wh-w8c3-cv3g twice',
  ]);
});

test('GitHub advisories (GHSA) name packages of every ecosystem; PyPA advisories (PYSEC) only PyPI ones', () => {
  assert.deepEqual(acceptanceProblems(semverAcceptance({ advisories: ['GHSA-3qgw-g8j9-rcg4', 'PYSEC-2026-7'] }), NOW), []);
  assert.deepEqual(acceptanceProblems(acceptance({ advisories: ['PYSEC-2026-7'] }), NOW), [
    'acceptance for npm glob lists "PYSEC-2026-7", which is not a GHSA identifier',
  ]);
  assert.deepEqual(acceptanceProblems(semverAcceptance({ advisories: ['CVE-2026-0001'] }), NOW), [
    'acceptance for PyPI semver lists "CVE-2026-0001", which is not a GHSA or PYSEC identifier',
  ]);
});

test('each consumer says where it installs and how it uses the package', () => {
  const problems = acceptanceProblems(acceptance({ consumers: { jest: { install: 'sometimes', note: 'x' }, nx: 'patterns' } }), NOW);
  assert.deepEqual(problems, [
    'acceptance for npm glob: consumer jest has an unknown field "note"',
    'acceptance for npm glob: consumer jest must say whether it installs for "development" or at "runtime"',
    'acceptance for npm glob: consumer jest must say how it uses glob',
    'acceptance for npm glob: consumer nx must be { install, use }',
  ]);
});

test('the same advisory accepted twice for a package fails: one reason, one date', () => {
  const { failures } = judge({ accepted: [acceptance(), acceptance({ reviewBy: dayFromNow(60) })] });
  assert.ok(failures.includes(`GHSA-c6wh-w8c3-cv3g is accepted twice for npm glob in ${BASELINE}`), failures.join('\n'));
});

test('acceptances, advisories and consumers that no longer match anything are reported, so they can be removed', () => {
  const stale = withConsumers({ 'mjml-cli': { install: 'runtime', use: 'a command line nobody runs' } });
  stale.advisories = ['GHSA-c6wh-w8c3-cv3g', 'GHSA-3g3m-2fjr-6pw4'];
  const gone = acceptance({
    package: 'tar',
    severity: 'high',
    advisories: ['GHSA-25mm-r35j-6hgm'],
    consumers: { pacote: { install: 'development', use: 'reads manifests' } },
  });
  const verdict = judge({ accepted: [stale, gone], vulnerable: [glob13(IGNORE_BYPASS), glob7(IGNORE_BYPASS)] });
  assert.deepEqual(verdict.failures, []);
  for (const note of [
    `GHSA-3g3m-2fjr-6pw4 (npm glob) no longer covers any copy: remove it from ${BASELINE}`,
    `GHSA-25mm-r35j-6hgm (npm tar) no longer covers any copy: remove it from ${BASELINE}`,
    'the acceptance for npm glob (GHSA-c6wh-w8c3-cv3g and 1 more) names mjml-cli, which no longer loads a covered copy: remove it',
  ]) {
    assert.ok(verdict.notes.includes(note), `missing note: ${note}\n${verdict.notes.join('\n')}`);
  }
});

// ── The real baseline ───────────────────────────────────────────────────────────────────────────
const baseline = () => JSON.parse(fs.readFileSync(path.join(ROOT, BASELINE), 'utf8'));

test('the real baseline: every acceptance says why, what blocks the fix, who loads the package and until when', () => {
  const { $comment, acceptedAdvisories, ...rest } = baseline();
  assert.ok(typeof $comment === 'string' && Array.isArray(acceptedAdvisories));
  assert.deepEqual(rest, {});
  const seen = new Set();
  for (const entry of acceptedAdvisories) {
    assert.deepEqual(acceptanceProblems(entry), [], `${entry.ecosystem} ${entry.package}: ${JSON.stringify(entry.advisories)}`);
    for (const id of entry.advisories) {
      const key = `${entry.ecosystem} ${entry.package} ${id}`;
      assert.ok(!seen.has(key), `${key} is accepted twice`);
      seen.add(key);
    }
  }
});

test('the real baseline names packages and consumers that a judged lockfile locks, in the name the lockfile gives them', () => {
  // Offline, so that a misspelt name fails here and not only when the gate asks the registries.
  const judged = LOCKFILES.filter((entry) => entry.judgedBy === 'tools/supply-chain/advisory-gate.mjs');
  const locked = { npm: new Set(), PyPI: new Set() };
  for (const { file, ecosystem } of judged) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    if (ecosystem === 'npm') {
      for (const location of Object.keys(JSON.parse(text).packages)) {
        if (location.includes('node_modules/')) locked.npm.add(location.slice(location.lastIndexOf('node_modules/') + 'node_modules/'.length));
      }
    } else {
      for (const pkg of parseRequirementsLock(text, file).packages) locked.PyPI.add(pkg.name);
    }
  }
  for (const entry of baseline().acceptedAdvisories) {
    assert.ok(locked[entry.ecosystem].has(entry.package), `${entry.ecosystem} ${entry.package} is locked by no judged lockfile`);
    for (const name of Object.keys(entry.consumers)) {
      assert.ok(name === ROOT_CONSUMER || locked[entry.ecosystem].has(name), `${entry.ecosystem} ${entry.package}: consumer ${name} is locked by no judged lockfile`);
    }
  }
});
