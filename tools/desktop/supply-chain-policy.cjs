'use strict';
/**
 * The desktop shell's own supply-chain rules, apart from npm and the registry so that they can be
 * tested (apps/desktop/supply-chain-policy.test.js). tools/desktop/audit-gate.mjs feeds them
 * `npm query ':vuln'` output.
 *
 * What the installer ships and Electron itself admit no advisory at all. Every other copy in the
 * monorepo's locked tree, the desktop build tooling included, is judged by the monorepo policy
 * (tools/supply-chain/advisory-policy.cjs) against tools/supply-chain/accepted-advisories.json.
 */
const { describe } = require('../supply-chain/advisory-policy.cjs');
const { advisoriesOf, advisoryId } = require('../supply-chain/npm-inventory.cjs');

/** Rule 2: nothing in the installer may carry an advisory, of any severity. */
function judgeInstaller(vulnerable) {
  return vulnerable.map((copy) => {
    const ids = advisoriesOf(copy).map((a) => `${a.severity} ${advisoryId(a)}`).join(', ');
    return `runtime dependency ${describe(copy)} ships in the installer: ${ids}`;
  });
}

/** Rule 3: Electron carries no advisory, of any severity. No acceptance applies to it. */
function judgeElectron(vulnerable) {
  return vulnerable
    .filter((copy) => copy.name === 'electron')
    .map((copy) => `${describe(copy)} has an advisory (${advisoriesOf(copy).map(advisoryId).join(', ')}); raise it before release`);
}

module.exports = { judgeElectron, judgeInstaller };
