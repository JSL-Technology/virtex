'use strict';
/**
 * The npm side of the dependency-advisory gate: `npm query ':vuln' --package-lock-only` output,
 * turned into the copies the policy judges (advisory-policy.cjs).
 *
 * npm answers per copy. A raw copy is one entry of `npm query` output:
 * `{ name, version, location, from, queryContext }`. npm checks the copy's own version against each
 * advisory's range, so an advisory against glob 13 is never charged to a glob 7. `from` lists the
 * locations of the packages whose dependency edges resolve to the copy ("" is the root project),
 * so a vulnerable package many levels down is seen with whatever loads it. `queryContext.advisories`
 * lists the advisories, each `{ id, url, title, severity, vulnerable_versions }`.
 */
const { ROOT_CONSUMER } = require('./advisory-policy.cjs');

const advisoriesOf = (copy) => copy.queryContext?.advisories ?? [];

/** The GHSA identifier, which is what an acceptance names; npm's numeric id when there is none. */
const advisoryId = (advisory) => advisory.url?.split('/').pop() || `npm-${advisory.id}`;

const nameAt = (location) => location.slice(location.lastIndexOf('node_modules/') + 'node_modules/'.length);

/**
 * Who loads a copy, and whether each of them is installed in production: whatever
 * `npm ci --omit=dev` installs, which is every package the lockfile does not mark `dev`
 * (`devOptional` included).
 *
 * @param {object} copy          one entry of `npm query` output
 * @param {object} lockPackages  `packages` of the same package-lock.json
 * @returns {{ name: string, location: string, install: 'development' | 'runtime' }[]}
 */
function consumersOf(copy, lockPackages) {
  const consumers = [];
  for (const location of new Set(copy.from ?? [])) {
    if (location === '') {
      // The root's own dependency: runtime when it is one the root ships with.
      const root = lockPackages[''] ?? {};
      const shipped = ['dependencies', 'optionalDependencies', 'peerDependencies'].some((kind) => root[kind]?.[copy.name]);
      consumers.push({ name: ROOT_CONSUMER, location: '(root)', install: shipped ? 'runtime' : 'development' });
    } else {
      consumers.push({ name: nameAt(location), location, install: lockPackages[location]?.dev ? 'development' : 'runtime' });
    }
  }
  return consumers;
}

/**
 * @param {object[]} vulnerable    `npm query ':vuln' --package-lock-only` output
 * @param {object}   lockPackages  `packages` of the same package-lock.json
 * @returns {object[]} the copies, as advisory-policy.cjs judges them
 */
function npmCopies(vulnerable, lockPackages) {
  return vulnerable.map((copy) => ({
    ecosystem: 'npm',
    name: copy.name,
    version: copy.version,
    location: copy.location,
    consumers: consumersOf(copy, lockPackages),
    advisories: advisoriesOf(copy).map((advisory) => ({
      id: advisoryId(advisory),
      severity: advisory.severity,
      title: advisory.title,
      url: advisory.url,
    })),
  }));
}

module.exports = { advisoriesOf, advisoryId, consumersOf, npmCopies };
