'use strict';
/**
 * The desktop supply-chain policy, apart from npm and the registry so that it can be tested.
 *
 * tools/desktop/audit-gate.mjs asks npm two questions about a locked tree — which copies the build
 * tooling reaches (`npm query`) and which copies an advisory covers (`npm query ':vuln'`) — and
 * hands the answers to the judges below. The rules themselves are documented on the gate.
 *
 * A "copy" is one entry of `npm query` output: `{ name, version, location }`, and for `:vuln`
 * output also `queryContext.advisories`, each `{ id, url, title, severity, vulnerable_versions }`.
 */

const RANK = { info: 0, low: 1, moderate: 2, high: 3, critical: 4 };

/**
 * How far ahead an acceptance may be reviewed, by the highest severity it covers. A severity that
 * is not here (critical) cannot be accepted at all.
 */
const REVIEW_HORIZON_DAYS = { info: 180, low: 180, moderate: 180, high: 90 };

/** electron-builder and the packages of its own family; everything they load is judged with them. */
const BUILD_FAMILY = [
  'electron-builder',
  'app-builder-lib',
  'dmg-builder',
  'builder-util',
  'builder-util-runtime',
  'electron-builder-squirrel-windows',
  '@electron/universal',
  '@electron/notarize',
  '@electron/osx-sign',
  '@electron/fuses',
  '@electron/asar',
  '@electron/rebuild',
];

const DAY_MS = 24 * 60 * 60 * 1000;
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

/** The `npm query` selector for the build family and every package it depends on, at any depth. */
function buildToolingSelector(family = BUILD_FAMILY) {
  const members = `:is(${family.map((name) => `[name="${name}"]`).join(', ')})`;
  return `${members}, ${members} *`;
}

const advisoriesOf = (copy) => copy.queryContext?.advisories ?? [];
/** The GHSA identifier, which is what an acceptance names; npm's numeric id when there is none. */
const advisoryId = (advisory) => advisory.url?.split('/').pop() || `npm-${advisory.id}`;
const describe = (copy) => `${copy.name}@${copy.version} (${copy.location})`;

/** What is wrong with an acceptance as written, whatever it is matched against. */
function acceptanceProblems(entry, now = Date.now()) {
  const label = `acceptance for ${entry.package || '(no package)'}`;
  const problems = [];
  if (typeof entry.package !== 'string' || !entry.package) problems.push(`${label} names no package`);
  if (!Array.isArray(entry.advisories) || entry.advisories.length === 0) {
    problems.push(`${label} lists no advisories`);
  } else {
    for (const id of entry.advisories) {
      if (!/^GHSA(-[23456789cfghjmpqrvwx]{4}){3}$/.test(id)) problems.push(`${label} lists "${id}", which is not a GHSA identifier`);
    }
  }
  const acceptable = Object.hasOwn(REVIEW_HORIZON_DAYS, entry.severity);
  if (!acceptable) {
    problems.push(`${label} covers "${entry.severity}": only ${Object.keys(REVIEW_HORIZON_DAYS).join(', ')} can be accepted`);
  }
  if (!entry.scope || !entry.reason) problems.push(`${label} must give a scope and a reason`);
  if (entry.severity === 'high' && !entry.blockedBy) problems.push(`${label} covers a high: it must say what blocks the fix (blockedBy)`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.reviewBy ?? '')) {
    problems.push(`${label} has no review date`);
  } else if (acceptable) {
    const days = REVIEW_HORIZON_DAYS[entry.severity];
    const horizon = isoDay(now + days * DAY_MS);
    if (entry.reviewBy > horizon) {
      problems.push(`${label} is reviewed on ${entry.reviewBy}, beyond the ${days} days a ${entry.severity} may be accepted for (${horizon})`);
    }
  }
  return problems;
}

/** Why this advisory on this copy fails the build, or null when it is accepted. */
function refusalOf(advisory, copy, acceptance, today) {
  if (RANK[advisory.severity] >= RANK.critical) return 'a critical in the build tooling is never accepted: update or replace the package';
  if (!acceptance) return 'is not accepted in security-baseline.json';
  if (acceptance.package !== copy.name) return `is accepted for ${acceptance.package}, not for ${copy.name}`;
  if (!(RANK[advisory.severity] <= RANK[acceptance.severity])) {
    return `was accepted as ${acceptance.severity} and is now ${advisory.severity}: review it`;
  }
  if (acceptance.reviewBy < today) return `acceptance expired on ${acceptance.reviewBy}: review it`;
  return null;
}

/** Rule 2: nothing in the installer may carry an advisory, of any severity. */
function judgeInstaller(vulnerable) {
  return vulnerable.map((copy) => {
    const ids = advisoriesOf(copy).map((a) => `${a.severity} ${advisoryId(a)}`).join(', ');
    return `runtime dependency ${describe(copy)} ships in the installer: ${ids}`;
  });
}

/**
 * Rule 3: Electron carries no advisory, and every advisory on a copy the build tooling reaches is
 * accepted.
 *
 * @param {object}      input
 * @param {object[]}    input.acceptedAdvisories  `acceptedAdvisories` from security-baseline.json
 * @param {Set<string>} input.buildCopies         locations of the copies the build tooling reaches
 * @param {object[]}    input.vulnerable          `npm query ':vuln'` over the same tree
 * @param {number}      [input.now]
 * @returns {{ failures: string[], notes: string[] }}
 */
function judgeBuildTooling({ acceptedAdvisories, buildCopies, vulnerable, now = Date.now() }) {
  const failures = [];
  const notes = [];
  const today = isoDay(now);

  const acceptances = new Map();
  for (const entry of acceptedAdvisories) {
    failures.push(...acceptanceProblems(entry, now));
    for (const id of entry.advisories ?? []) {
      if (acceptances.has(id)) failures.push(`${id} is accepted twice in security-baseline.json`);
      acceptances.set(id, entry);
    }
  }

  for (const copy of vulnerable.filter((c) => c.name === 'electron')) {
    failures.push(`${describe(copy)} has an advisory (${advisoriesOf(copy).map(advisoryId).join(', ')}); raise it before release`);
  }

  const matched = new Set();
  for (const copy of vulnerable.filter((c) => buildCopies.has(c.location))) {
    for (const advisory of advisoriesOf(copy)) {
      const id = advisoryId(advisory);
      const acceptance = acceptances.get(id);
      const refusal = refusalOf(advisory, copy, acceptance, today);
      if (refusal) {
        failures.push(`${describe(copy)}: ${advisory.severity} ${id} ${refusal}`);
      } else {
        matched.add(id);
        notes.push(`${copy.name}: ${id} (${advisory.severity}) accepted until ${acceptance.reviewBy}`);
      }
    }
  }

  // An acceptance outlives its reason when the copy is updated or the advisory withdrawn. Left in
  // place, it would accept the advisory again, unreviewed, if it ever came back.
  for (const [id, entry] of acceptances) {
    if (!matched.has(id)) notes.push(`${id} (${entry.package}) no longer reaches the build tooling: remove its acceptance`);
  }

  return { failures, notes: [...new Set(notes)] };
}

module.exports = {
  BUILD_FAMILY,
  RANK,
  REVIEW_HORIZON_DAYS,
  acceptanceProblems,
  advisoryId,
  buildToolingSelector,
  judgeBuildTooling,
  judgeInstaller,
};
