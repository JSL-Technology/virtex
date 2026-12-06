'use strict';
// The desktop shell's own supply-chain rules (tools/desktop/supply-chain-policy.cjs), judged on
// fixtures shaped like `npm query` output, so that they are exercised without a registry. The gate
// that feeds them real answers is tools/desktop/audit-gate.mjs. Every other copy in the monorepo's
// locked tree, the build tooling included, is judged by tools/supply-chain/advisory-policy.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { judgeElectron, judgeInstaller } = require(path.join(__dirname, '..', '..', 'tools', 'desktop', 'supply-chain-policy.cjs'));

const advisory = (ghsa, severity) => ({ id: 1, url: `https://github.com/advisories/${ghsa}`, title: ghsa, severity });
const copy = (name, version, location, ...advisories) => ({ name, version, location, from: [''], queryContext: { advisories } });

test('Electron with any advisory fails, at any severity: no acceptance applies to it', () => {
  const electron = copy('electron', '45.2.3', 'node_modules/electron', advisory('GHSA-2222-3333-4444', 'low'));
  assert.deepEqual(judgeElectron([electron]), [
    'electron@45.2.3 (node_modules/electron) has an advisory (GHSA-2222-3333-4444); raise it before release',
  ]);
  assert.deepEqual(judgeElectron([]), []);
});

test('only Electron is judged by the Electron rule', () => {
  const builder = copy('app-builder-lib', '26.18.0', 'node_modules/app-builder-lib', advisory('GHSA-2222-3333-4444', 'moderate'));
  assert.deepEqual(judgeElectron([builder]), []);
});

test('anything with an advisory in the installer fails, at any severity', () => {
  const low = copy('lodash.isequal', '4.5.0', 'node_modules/lodash.isequal', advisory('GHSA-2222-3333-4444', 'low'));
  assert.deepEqual(judgeInstaller([low]), [
    'runtime dependency lodash.isequal@4.5.0 (node_modules/lodash.isequal) ships in the installer: low GHSA-2222-3333-4444',
  ]);
  assert.deepEqual(judgeInstaller([]), []);
});
