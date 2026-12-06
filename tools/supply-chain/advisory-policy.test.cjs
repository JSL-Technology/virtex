'use strict';
// The monorepo's advisory policy (advisory-policy.cjs), judged on fixtures shaped like `npm query`
// output and package-lock.json, so that every rule is exercised without a registry. The gate that
// feeds it real answers is advisory-gate.mjs; the last test checks the real baseline.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  BASELINE,
  JUSTIFICATIONS,
  REVIEW_HORIZON_DAYS,
  acceptanceProblems,
  consumersOf,
  judgeAdvisories,
} = require('./advisory-policy.cjs');

const NOW = Date.parse('2026-12-06T12:00:00Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const dayFromNow = (days) => new Date(NOW + days * DAY_MS).toISOString().slice(0, 10);

const advisory = (ghsa, severity) => ({ id: 1, url: `https://github.com/advisories/${ghsa}`, title: ghsa, severity });
const copy = (name, version, location, from, ...advisories) => ({ name, version, location, from, queryContext: { advisories } });

// The root ships @fastify/static and develops with jest-config and @electron/asar. @fastify/static
// and jest-config share the hoisted glob 13; @electron/asar has a glob 7 of its own.
const LOCK = {
  '': { name: 'virtex', dependencies: { '@fastify/static': '^10.1.5' }, devDependencies: { 'jest-config': '^30.5.2', glob: '^13.0.0' } },
  'node_modules/@fastify/static': { version: '10.1.5' },
  'node_modules/jest-config': { version: '30.5.2', dev: true },
  'node_modules/ts-node': { version: '10.9.2', devOptional: true },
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

const judge = ({ accepted = [], vulnerable = [] }) =>
  judgeAdvisories({ acceptedAdvisories: accepted, vulnerable, lockPackages: LOCK, now: NOW });

test('an advisory nobody accepted fails; an accepted one passes and says until when, on how many copies, and where they install', () => {
  assert.deepEqual(judge({ vulnerable: [glob7(IGNORE_BYPASS)] }).failures, [
    `glob@7.2.3 (${GLOB_7}): moderate GHSA-c6wh-w8c3-cv3g is not accepted in ${BASELINE}`,
  ]);

  const verdict = judge({ accepted: [acceptance()], vulnerable: [glob13(IGNORE_BYPASS), glob7(IGNORE_BYPASS)] });
  assert.deepEqual(verdict.failures, []);
  assert.deepEqual(verdict.notes, [
    `glob: GHSA-c6wh-w8c3-cv3g (moderate) accepted until ${dayFromNow(30)}, 2 copies, installed in production`,
  ]);
});

test('an advisory is charged to the copy it covers, with that copy\'s consumers only', () => {
  // glob 13 carries an advisory glob 7 does not: @electron/asar, which loads glob 7, need not be named.
  const signal = acceptance({
    advisories: ['GHSA-3g3m-2fjr-6pw4'],
    consumers: { '@fastify/static': acceptance().consumers['@fastify/static'], 'jest-config': acceptance().consumers['jest-config'] },
  });
  const verdict = judge({ accepted: [signal], vulnerable: [glob13(SIGNAL_BYPASS), glob7()] });
  assert.deepEqual(verdict.failures, []);
});

test('consumers and where they install are read from the lockfile', () => {
  // `dev` is development-only; anything else, devOptional included, is installed by `npm ci
  // --omit=dev`. The root's own dependency installs where the root declares it.
  const sharedGlob = copy('glob', '13.0.6', GLOB_13, ['', 'node_modules/jest-config', 'node_modules/ts-node', 'node_modules/@fastify/static']);
  assert.deepEqual(consumersOf(sharedGlob, LOCK), [
    { name: '(root)', location: '(root)', install: 'development' },
    { name: 'jest-config', location: 'node_modules/jest-config', install: 'development' },
    { name: 'ts-node', location: 'node_modules/ts-node', install: 'runtime' },
    { name: '@fastify/static', location: 'node_modules/@fastify/static', install: 'runtime' },
  ]);
  const shipped = copy('@fastify/static', '10.1.5', 'node_modules/@fastify/static', ['']);
  assert.deepEqual(consumersOf(shipped, LOCK), [{ name: '(root)', location: '(root)', install: 'runtime' }]);
});

test('a consumer the acceptance does not name fails: its reason was written for the consumers it names', () => {
  const verdict = judge({ accepted: [withConsumers({ 'jest-config': undefined })], vulnerable: [glob13(IGNORE_BYPASS)] });
  assert.deepEqual(verdict.failures, [
    'glob@13.0.6 (node_modules/glob) is loaded by jest-config (node_modules/jest-config, development), which the acceptance for glob (GHSA-c6wh-w8c3-cv3g) does not cover: review it',
  ]);
});

test('a consumer accepted for development that now installs in production fails', () => {
  const devOnly = withConsumers({ '@fastify/static': { install: 'development', use: 'was a build tool' } });
  const { failures } = judge({ accepted: [devOnly], vulnerable: [glob13(IGNORE_BYPASS)] });
  assert.deepEqual(failures, [
    'glob@13.0.6 (node_modules/glob) is loaded by @fastify/static (node_modules/@fastify/static), which now installs in production; the acceptance for glob (GHSA-c6wh-w8c3-cv3g) covers it for development only: review it',
  ]);
});

test('a consumer accepted at runtime that now installs for development only is reported, not failed', () => {
  const runtime = withConsumers({ 'jest-config': { install: 'runtime', use: 'globs the projects of our jest configuration' } });
  const verdict = judge({ accepted: [runtime], vulnerable: [glob13(IGNORE_BYPASS)] });
  assert.deepEqual(verdict.failures, []);
  assert.ok(
    verdict.notes.includes('the acceptance for glob (GHSA-c6wh-w8c3-cv3g) says jest-config installs at runtime; it now installs for development only'),
    verdict.notes.join('\n'),
  );
});

test('a critical fails even when someone listed it as accepted', () => {
  const listed = acceptance({ package: 'cross-spawn', severity: 'critical', advisories: ['GHSA-3xgq-45jj-v275'], consumers: { 'builder-util': { install: 'development', use: 'spawns' } } });
  const crossSpawn = copy('cross-spawn', '7.0.6', 'node_modules/cross-spawn', ['node_modules/builder-util'], advisory('GHSA-3xgq-45jj-v275', 'critical'));
  const { failures } = judge({ accepted: [listed], vulnerable: [crossSpawn] });
  assert.ok(failures.some((f) => f.includes('covers "critical"')), failures.join('\n'));
  assert.ok(
    failures.includes('cross-spawn@7.0.6 (node_modules/cross-spawn): critical GHSA-3xgq-45jj-v275 is critical, and a critical is never accepted: update or replace the package'),
    failures.join('\n'),
  );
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

test('every acceptance says what blocks the fix; a high is accepted for at most 90 days, anything else for 180', () => {
  assert.deepEqual(acceptanceProblems(acceptance({ blockedBy: ' ' }), NOW), ['acceptance for glob must say what blocks the fix (blockedBy)']);

  const high = acceptance({ package: 'tar', severity: 'high', advisories: ['GHSA-25mm-r35j-6hgm'] });
  assert.equal(REVIEW_HORIZON_DAYS.high, 90);
  assert.deepEqual(acceptanceProblems({ ...high, reviewBy: dayFromNow(90) }, NOW), []);
  assert.deepEqual(acceptanceProblems({ ...high, reviewBy: dayFromNow(91) }, NOW), [
    `acceptance for tar is reviewed on ${dayFromNow(91)}, beyond the 90 days a high may be accepted for (${dayFromNow(90)})`,
  ]);

  assert.deepEqual(acceptanceProblems(acceptance({ reviewBy: dayFromNow(180) }), NOW), []);
  assert.deepEqual(acceptanceProblems(acceptance({ reviewBy: dayFromNow(181) }), NOW), [
    `acceptance for glob is reviewed on ${dayFromNow(181)}, beyond the 180 days a moderate may be accepted for (${dayFromNow(180)})`,
  ]);
});

test('an acceptance names its package, real advisories, a VEX justification, a reason, its consumers and a real date', () => {
  const problems = acceptanceProblems({ severity: 'moderate', advisories: ['CVE-2026-0001'], reviewBy: '2027-02-30', scope: 'build-time only' }, NOW);
  assert.deepEqual(problems, [
    'acceptance for (no package) has an unknown field "scope"',
    'acceptance for (no package) names no package',
    'acceptance for (no package) lists "CVE-2026-0001", which is not a GHSA identifier',
    `acceptance for (no package) must state its justification, one of: ${JUSTIFICATIONS.join(', ')}`,
    'acceptance for (no package) gives no reason',
    'acceptance for (no package) must say what blocks the fix (blockedBy)',
    'acceptance for (no package) names no consumers',
    'acceptance for (no package) has no review date',
  ]);
  assert.ok(JUSTIFICATIONS.includes('vulnerable_code_not_in_execute_path'));
  assert.deepEqual(acceptanceProblems(acceptance({ advisories: [] }), NOW), ['acceptance for glob lists no advisories']);
  assert.deepEqual(acceptanceProblems(acceptance({ advisories: ['GHSA-c6wh-w8c3-cv3g', 'GHSA-c6wh-w8c3-cv3g'] }), NOW), [
    'acceptance for glob lists GHSA-c6wh-w8c3-cv3g twice',
  ]);
});

test('each consumer says where it installs and how it uses the package', () => {
  const problems = acceptanceProblems(acceptance({ consumers: { jest: { install: 'sometimes', note: 'x' }, nx: 'patterns' } }), NOW);
  assert.deepEqual(problems, [
    'acceptance for glob: consumer jest has an unknown field "note"',
    'acceptance for glob: consumer jest must say whether it installs for "development" or at "runtime"',
    'acceptance for glob: consumer jest must say how it uses glob',
    'acceptance for glob: consumer nx must be { install, use }',
  ]);
});

test('the same advisory accepted twice for a package fails: one reason, one date', () => {
  const { failures } = judge({ accepted: [acceptance(), acceptance({ reviewBy: dayFromNow(60) })] });
  assert.ok(failures.includes(`GHSA-c6wh-w8c3-cv3g is accepted twice for glob in ${BASELINE}`), failures.join('\n'));
});

test('acceptances, advisories and consumers that no longer match anything are reported, so they can be removed', () => {
  const stale = withConsumers({ 'mjml-cli': { install: 'runtime', use: 'a command line nobody runs' } });
  stale.advisories = ['GHSA-c6wh-w8c3-cv3g', 'GHSA-3g3m-2fjr-6pw4'];
  const gone = acceptance({ package: 'tar', severity: 'high', advisories: ['GHSA-25mm-r35j-6hgm'], consumers: { pacote: { install: 'development', use: 'reads manifests' } } });
  const verdict = judge({ accepted: [stale, gone], vulnerable: [glob13(IGNORE_BYPASS), glob7(IGNORE_BYPASS)] });
  assert.deepEqual(verdict.failures, []);
  for (const note of [
    `GHSA-3g3m-2fjr-6pw4 (glob) no longer covers any copy: remove it from ${BASELINE}`,
    `GHSA-25mm-r35j-6hgm (tar) no longer covers any copy: remove it from ${BASELINE}`,
    'the acceptance for glob (GHSA-c6wh-w8c3-cv3g and 1 more) names mjml-cli, which no longer loads a covered copy: remove it',
  ]) {
    assert.ok(verdict.notes.includes(note), `missing note: ${note}\n${verdict.notes.join('\n')}`);
  }
});

test('the real baseline: every acceptance says why, what blocks the fix, who loads the package and until when', () => {
  const file = path.join(__dirname, '..', '..', BASELINE);
  const baseline = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(Object.keys(baseline).sort(), ['$comment', 'acceptedAdvisories']);
  const seen = new Set();
  for (const entry of baseline.acceptedAdvisories) {
    assert.deepEqual(acceptanceProblems(entry), [], `${entry.package}: ${JSON.stringify(entry.advisories)}`);
    for (const id of entry.advisories) {
      const key = `${entry.package} ${id}`;
      assert.ok(!seen.has(key), `${key} is accepted twice`);
      seen.add(key);
    }
  }
});
