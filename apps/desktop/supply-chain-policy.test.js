'use strict';
// The desktop supply-chain policy (tools/desktop/supply-chain-policy.cjs), judged on fixtures shaped
// like `npm query` output, so that every rule is exercised without a registry. The gate that feeds
// it real answers is tools/desktop/audit-gate.mjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const {
  REVIEW_HORIZON_DAYS,
  acceptanceProblems,
  buildToolingSelector,
  judgeBuildTooling,
  judgeInstaller,
} = require(path.join(__dirname, '..', '..', 'tools', 'desktop', 'supply-chain-policy.cjs'));

const NOW = Date.parse('2026-12-05T12:00:00Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const dayFromNow = (days) => new Date(NOW + days * DAY_MS).toISOString().slice(0, 10);

const advisory = (ghsa, severity) => ({ id: 1, url: `https://github.com/advisories/${ghsa}`, title: ghsa, severity });
const copy = (name, version, location, ...advisories) => ({ name, version, location, queryContext: { advisories } });
const acceptance = (overrides = {}) => ({
  package: 'glob',
  severity: 'moderate',
  advisories: ['GHSA-c6wh-w8c3-cv3g'],
  scope: 'build-time only',
  reason: 'the vulnerable option is never passed',
  reviewBy: dayFromNow(30),
  ...overrides,
});

const GLOB_7 = 'node_modules/@electron/asar/node_modules/glob';
const IGNORE_BYPASS = advisory('GHSA-c6wh-w8c3-cv3g', 'moderate');

const judge = ({ accepted = [], reached = [], vulnerable = [] }) =>
  judgeBuildTooling({ acceptedAdvisories: accepted, buildCopies: new Set(reached), vulnerable, now: NOW });

test('the build tooling is the family and everything it depends on, at any depth', () => {
  const selector = buildToolingSelector(['electron-builder', '@electron/asar']);
  assert.equal(selector, ':is([name="electron-builder"], [name="@electron/asar"]), :is([name="electron-builder"], [name="@electron/asar"]) *');
});

test('an advisory is charged to the copy it covers, not to every copy of the package', () => {
  // The defect npm audit's per-name report caused: glob 13's advisory charged to asar's glob 7.
  const glob13 = copy('glob', '13.0.6', 'node_modules/glob', advisory('GHSA-3g3m-2fjr-6pw4', 'moderate'));
  const verdict = judge({ reached: [GLOB_7], vulnerable: [glob13] });
  assert.deepEqual(verdict.failures, []);
});

test('a copy the tooling reaches at any depth is judged, whatever its dependents report', () => {
  // The other defect: cross-spawn, two levels below builder-util, had a critical nobody saw.
  const crossSpawn = copy('cross-spawn', '7.0.6', 'node_modules/cross-spawn', advisory('GHSA-ghv9-86vm-4v8m', 'critical'));
  const verdict = judge({ reached: ['node_modules/cross-spawn'], vulnerable: [crossSpawn] });
  assert.deepEqual(verdict.failures, [
    'cross-spawn@7.0.6 (node_modules/cross-spawn): critical GHSA-ghv9-86vm-4v8m a critical in the build tooling is never accepted: update or replace the package',
  ]);
});

test('a critical fails even when someone listed it as accepted', () => {
  const listed = acceptance({ package: 'cross-spawn', severity: 'critical', advisories: ['GHSA-ghv9-86vm-4v8m'] });
  const crossSpawn = copy('cross-spawn', '7.0.6', 'node_modules/cross-spawn', advisory('GHSA-ghv9-86vm-4v8m', 'critical'));
  const { failures } = judge({ accepted: [listed], reached: ['node_modules/cross-spawn'], vulnerable: [crossSpawn] });
  assert.ok(failures.some((f) => f.includes('covers "critical"')), failures.join('\n'));
  assert.ok(failures.some((f) => f.includes('never accepted')), failures.join('\n'));
});

test('an advisory nobody accepted fails; an accepted one passes and says until when', () => {
  const glob7 = copy('glob', '7.2.3', GLOB_7, IGNORE_BYPASS);
  assert.deepEqual(judge({ reached: [GLOB_7], vulnerable: [glob7] }).failures, [
    `glob@7.2.3 (${GLOB_7}): moderate GHSA-c6wh-w8c3-cv3g is not accepted in security-baseline.json`,
  ]);

  const verdict = judge({ accepted: [acceptance()], reached: [GLOB_7], vulnerable: [glob7] });
  assert.deepEqual(verdict.failures, []);
  assert.deepEqual(verdict.notes, [`glob: GHSA-c6wh-w8c3-cv3g (moderate) accepted until ${dayFromNow(30)}`]);
});

test('an acceptance covers the package it names, and no other', () => {
  const wrongPackage = acceptance({ package: 'minimatch' });
  const { failures } = judge({ accepted: [wrongPackage], reached: [GLOB_7], vulnerable: [copy('glob', '7.2.3', GLOB_7, IGNORE_BYPASS)] });
  assert.deepEqual(failures, [`glob@7.2.3 (${GLOB_7}): moderate GHSA-c6wh-w8c3-cv3g is accepted for minimatch, not for glob`]);
});

test('an advisory re-scored above what was accepted fails until it is reviewed', () => {
  const rescored = copy('glob', '7.2.3', GLOB_7, advisory('GHSA-c6wh-w8c3-cv3g', 'high'));
  const { failures } = judge({ accepted: [acceptance()], reached: [GLOB_7], vulnerable: [rescored] });
  assert.deepEqual(failures, [`glob@7.2.3 (${GLOB_7}): high GHSA-c6wh-w8c3-cv3g was accepted as moderate and is now high: review it`]);
});

test('an expired acceptance fails', () => {
  const expired = acceptance({ reviewBy: dayFromNow(-1) });
  const { failures } = judge({ accepted: [expired], reached: [GLOB_7], vulnerable: [copy('glob', '7.2.3', GLOB_7, IGNORE_BYPASS)] });
  assert.deepEqual(failures, [`glob@7.2.3 (${GLOB_7}): moderate GHSA-c6wh-w8c3-cv3g acceptance expired on ${dayFromNow(-1)}: review it`]);
});

test('a high is accepted only with what blocks the fix, and for at most 90 days', () => {
  const high = acceptance({ package: 'tar', severity: 'high', advisories: ['GHSA-25mm-r35j-6hgm'], reviewBy: dayFromNow(60) });
  assert.deepEqual(acceptanceProblems(high, NOW), ['acceptance for tar covers a high: it must say what blocks the fix (blockedBy)']);

  const blocked = { ...high, blockedBy: 'no consumer admits the fixed major' };
  assert.deepEqual(acceptanceProblems(blocked, NOW), []);

  assert.equal(REVIEW_HORIZON_DAYS.high, 90);
  assert.deepEqual(acceptanceProblems({ ...blocked, reviewBy: dayFromNow(90) }, NOW), []);
  assert.deepEqual(acceptanceProblems({ ...blocked, reviewBy: dayFromNow(91) }, NOW), [
    `acceptance for tar is reviewed on ${dayFromNow(91)}, beyond the 90 days a high may be accepted for (${dayFromNow(90)})`,
  ]);
});

test('a moderate is accepted for at most 180 days', () => {
  assert.deepEqual(acceptanceProblems(acceptance({ reviewBy: dayFromNow(180) }), NOW), []);
  assert.deepEqual(acceptanceProblems(acceptance({ reviewBy: dayFromNow(181) }), NOW), [
    `acceptance for glob is reviewed on ${dayFromNow(181)}, beyond the 180 days a moderate may be accepted for (${dayFromNow(180)})`,
  ]);
});

test('an acceptance names a package, real advisories, a scope, a reason and a date', () => {
  const problems = acceptanceProblems({ severity: 'moderate', advisories: ['CVE-2026-0001'], reviewBy: 'soon' }, NOW);
  assert.deepEqual(problems, [
    'acceptance for (no package) names no package',
    'acceptance for (no package) lists "CVE-2026-0001", which is not a GHSA identifier',
    'acceptance for (no package) must give a scope and a reason',
    'acceptance for (no package) has no review date',
  ]);
  assert.deepEqual(acceptanceProblems(acceptance({ advisories: [] }), NOW), ['acceptance for glob lists no advisories']);
});

test('the same advisory accepted twice fails: one reason, one date', () => {
  const { failures } = judge({ accepted: [acceptance(), acceptance({ reviewBy: dayFromNow(60) })] });
  assert.ok(failures.includes('GHSA-c6wh-w8c3-cv3g is accepted twice in security-baseline.json'), failures.join('\n'));
});

test('an acceptance that no longer matches anything is reported, so it can be removed', () => {
  const verdict = judge({ accepted: [acceptance()], reached: [GLOB_7], vulnerable: [] });
  assert.deepEqual(verdict.failures, []);
  assert.deepEqual(verdict.notes, ['GHSA-c6wh-w8c3-cv3g (glob) no longer reaches the build tooling: remove its acceptance']);
});

test('Electron with any advisory fails, whatever reaches it and whatever is accepted', () => {
  const electron = copy('electron', '45.2.3', 'node_modules/electron', advisory('GHSA-2222-3333-4444', 'low'));
  const accepted = acceptance({ package: 'electron', severity: 'low', advisories: ['GHSA-2222-3333-4444'] });
  const { failures } = judge({ accepted: [accepted], reached: [], vulnerable: [electron] });
  assert.deepEqual(failures, ['electron@45.2.3 (node_modules/electron) has an advisory (GHSA-2222-3333-4444); raise it before release']);
});

test('anything with an advisory in the installer fails, at any severity', () => {
  const low = copy('lodash.isequal', '4.5.0', 'node_modules/lodash.isequal', advisory('GHSA-2222-3333-4444', 'low'));
  assert.deepEqual(judgeInstaller([low]), [
    'runtime dependency lodash.isequal@4.5.0 (node_modules/lodash.isequal) ships in the installer: low GHSA-2222-3333-4444',
  ]);
  assert.deepEqual(judgeInstaller([]), []);
});
