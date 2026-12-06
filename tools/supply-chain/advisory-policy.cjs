'use strict';
/**
 * The monorepo's dependency-advisory policy, apart from npm and the registry so that it can be
 * tested (advisory-policy.test.cjs).
 *
 * tools/supply-chain/advisory-gate.mjs asks npm which copies of the locked tree an advisory covers
 * (`npm query ':vuln' --package-lock-only`) and hands the answer, with the lockfile, to
 * judgeAdvisories(). The rules are documented on the gate.
 *
 * A "copy" is one entry of `npm query` output: `{ name, version, location, from, queryContext }`.
 * `from` lists the locations of the packages whose dependency edges resolve to the copy (its
 * consumers, "" being the root project), and `queryContext.advisories` the advisories whose
 * range covers the copy's own version, each `{ id, url, title, severity, vulnerable_versions }`.
 */

/** Where the acceptances live, relative to the repository root. */
const BASELINE = 'tools/supply-chain/accepted-advisories.json';

const RANK = { info: 0, low: 1, moderate: 2, high: 3, critical: 4 };

/**
 * How far ahead an acceptance may be reviewed, by the highest severity it covers. A severity that
 * is not here (critical) cannot be accepted at all.
 */
const REVIEW_HORIZON_DAYS = { info: 180, low: 180, moderate: 180, high: 90 };

/**
 * Whether a consumer is installed by `npm ci --omit=dev` ("runtime") or only for development.
 * The lockfile decides: a package marked `dev` is left out; anything else, `devOptional`
 * included, is installed.
 */
const INSTALLS = ['development', 'runtime'];

/**
 * The claim an acceptance makes, in the vocabulary of VEX "not_affected" statements (OpenVEX,
 * CSAF), so that it can be exported as one.
 */
const JUSTIFICATIONS = [
  'component_not_present',
  'vulnerable_code_not_present',
  'vulnerable_code_not_in_execute_path',
  'vulnerable_code_cannot_be_controlled_by_adversary',
  'inline_mitigations_already_exist',
];

const FIELDS = ['package', 'severity', 'advisories', 'justification', 'reason', 'blockedBy', 'consumers', 'reviewBy'];
const CONSUMER_FIELDS = ['install', 'use'];

/** The consumer name an acceptance uses for the root project's own dependency on a package. */
const ROOT_CONSUMER = '(root)';

const GHSA = /^GHSA(-[23456789cfghjmpqrvwx]{4}){3}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const isRealDay = (value) =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && isoDay(Date.parse(`${value}T00:00:00Z`)) === value;
const isText = (value) => typeof value === 'string' && value.trim().length > 0;
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

const advisoriesOf = (copy) => copy.queryContext?.advisories ?? [];
/** The GHSA identifier, which is what an acceptance names; npm's numeric id when there is none. */
const advisoryId = (advisory) => advisory.url?.split('/').pop() || `npm-${advisory.id}`;
const describe = (copy) => `${copy.name}@${copy.version} (${copy.location})`;
const nameAt = (location) => location.slice(location.lastIndexOf('node_modules/') + 'node_modules/'.length);
const entryLabel = (entry) => {
  const ids = Array.isArray(entry.advisories) ? entry.advisories : [];
  const shown = ids.length > 1 ? `${ids[0]} and ${ids.length - 1} more` : ids[0] ?? 'no advisories';
  return `the acceptance for ${entry.package} (${shown})`;
};

/**
 * Who loads a copy, and whether each of them is installed in production.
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

/** What is wrong with an acceptance as written, whatever it is matched against. */
function acceptanceProblems(entry, now = Date.now()) {
  const label = `acceptance for ${isText(entry.package) ? entry.package : '(no package)'}`;
  const problems = [];
  for (const key of Object.keys(entry)) {
    if (!FIELDS.includes(key)) problems.push(`${label} has an unknown field "${key}"`);
  }
  if (!isText(entry.package)) problems.push(`${label} names no package`);
  if (!Array.isArray(entry.advisories) || entry.advisories.length === 0) {
    problems.push(`${label} lists no advisories`);
  } else {
    for (const id of entry.advisories) {
      if (!GHSA.test(id)) problems.push(`${label} lists "${id}", which is not a GHSA identifier`);
    }
    for (const id of new Set(entry.advisories.filter((id, at) => entry.advisories.indexOf(id) !== at))) {
      problems.push(`${label} lists ${id} twice`);
    }
  }
  const acceptable = Object.hasOwn(REVIEW_HORIZON_DAYS, entry.severity);
  if (!acceptable) {
    problems.push(`${label} covers "${entry.severity}": only ${Object.keys(REVIEW_HORIZON_DAYS).join(', ')} can be accepted`);
  }
  if (!JUSTIFICATIONS.includes(entry.justification)) {
    problems.push(`${label} must state its justification, one of: ${JUSTIFICATIONS.join(', ')}`);
  }
  if (!isText(entry.reason)) problems.push(`${label} gives no reason`);
  if (!isText(entry.blockedBy)) problems.push(`${label} must say what blocks the fix (blockedBy)`);
  if (!isRecord(entry.consumers) || Object.keys(entry.consumers).length === 0) {
    problems.push(`${label} names no consumers`);
  } else {
    for (const [name, consumer] of Object.entries(entry.consumers)) {
      if (!isRecord(consumer)) {
        problems.push(`${label}: consumer ${name} must be { install, use }`);
        continue;
      }
      for (const key of Object.keys(consumer)) {
        if (!CONSUMER_FIELDS.includes(key)) problems.push(`${label}: consumer ${name} has an unknown field "${key}"`);
      }
      if (!INSTALLS.includes(consumer.install)) {
        problems.push(`${label}: consumer ${name} must say whether it installs for "development" or at "runtime"`);
      }
      if (!isText(consumer.use)) problems.push(`${label}: consumer ${name} must say how it uses ${entry.package}`);
    }
  }
  if (!isRealDay(entry.reviewBy)) {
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

/**
 * Every advisory on every copy of the locked tree is either absent or accepted.
 *
 * @param {object}   input
 * @param {object[]} input.acceptedAdvisories  `acceptedAdvisories` from the baseline
 * @param {object[]} input.vulnerable          `npm query ':vuln' --package-lock-only` output
 * @param {object}   input.lockPackages        `packages` of the same package-lock.json
 * @param {number}   [input.now]
 * @returns {{ failures: string[], notes: string[] }}
 */
function judgeAdvisories({ acceptedAdvisories, vulnerable, lockPackages, now = Date.now() }) {
  const failures = [];
  const notes = [];
  const today = isoDay(now);

  const acceptances = new Map(); // "package GHSA" → entry
  const acceptedFor = new Map(); // GHSA → packages it is accepted for
  for (const entry of acceptedAdvisories) {
    failures.push(...acceptanceProblems(entry, now));
    for (const id of Array.isArray(entry.advisories) ? entry.advisories : []) {
      const key = `${entry.package} ${id}`;
      if (acceptances.has(key) && acceptances.get(key) !== entry) failures.push(`${id} is accepted twice for ${entry.package} in ${BASELINE}`);
      acceptances.set(key, entry);
      acceptedFor.set(id, new Set([...(acceptedFor.get(id) ?? []), entry.package]));
    }
  }

  const matched = new Set(); // acceptance keys that cover at least one copy
  const reached = new Map(); // entry → consumer name → installs seen
  const covered = new Map(); // entry → { copies, runtime }

  for (const copy of vulnerable) {
    const consumers = consumersOf(copy, lockPackages);
    for (const advisory of advisoriesOf(copy)) {
      const id = advisoryId(advisory);
      const where = `${describe(copy)}: ${advisory.severity} ${id}`;
      const key = `${copy.name} ${id}`;
      const entry = acceptances.get(key);

      if (entry) {
        matched.add(key);
        const seen = reached.get(entry) ?? new Map();
        for (const consumer of consumers) seen.set(consumer.name, new Set([...(seen.get(consumer.name) ?? []), consumer.install]));
        reached.set(entry, seen);
      }
      if (RANK[advisory.severity] >= RANK.critical) {
        failures.push(`${where} is critical, and a critical is never accepted: update or replace the package`);
        continue;
      }
      if (!entry) {
        const others = acceptedFor.get(id);
        failures.push(others ? `${where} is accepted for ${[...others].join(', ')}, not for ${copy.name}` : `${where} is not accepted in ${BASELINE}`);
        continue;
      }
      if (!(RANK[advisory.severity] <= RANK[entry.severity])) {
        failures.push(`${where} was accepted as ${entry.severity} and is now ${advisory.severity}: review it`);
        continue;
      }
      if (entry.reviewBy < today) {
        failures.push(`${where} acceptance expired on ${entry.reviewBy}: review it`);
        continue;
      }

      // The reason was written for the consumers it names; it does not stretch to new ones.
      let consumersCovered = true;
      for (const consumer of consumers) {
        const declared = isRecord(entry.consumers) ? entry.consumers[consumer.name] : undefined;
        if (!declared) {
          consumersCovered = false;
          failures.push(
            `${describe(copy)} is loaded by ${consumer.name} (${consumer.location}, ${consumer.install}), which ${entryLabel(entry)} does not cover: review it`,
          );
        } else if (declared.install === 'development' && consumer.install === 'runtime') {
          consumersCovered = false;
          failures.push(
            `${describe(copy)} is loaded by ${consumer.name} (${consumer.location}), which now installs in production; ${entryLabel(entry)} covers it for development only: review it`,
          );
        }
      }
      if (consumersCovered) {
        const tally = covered.get(entry) ?? { copies: new Set(), runtime: false, ids: new Set() };
        tally.copies.add(copy.location);
        tally.ids.add(id);
        tally.runtime ||= consumers.some((consumer) => consumer.install === 'runtime');
        covered.set(entry, tally);
      }
    }
  }

  for (const [entry, tally] of covered) {
    const ids = tally.ids.size === 1 ? [...tally.ids][0] : `${tally.ids.size} advisories`;
    const copies = `${tally.copies.size} ${tally.copies.size === 1 ? 'copy' : 'copies'}`;
    notes.push(`${entry.package}: ${ids} (${entry.severity}) accepted until ${entry.reviewBy}, ${copies}, ${tally.runtime ? 'installed in production' : 'development only'}`);
  }

  // An acceptance outlives its reason when the copy is updated or the advisory withdrawn. Left in
  // place, it would accept the advisory again, unreviewed, if it ever came back.
  for (const [key, entry] of acceptances) {
    if (!matched.has(key)) notes.push(`${key.split(' ')[1]} (${entry.package}) no longer covers any copy: remove it from ${BASELINE}`);
  }
  for (const entry of acceptedAdvisories) {
    const seen = reached.get(entry);
    if (!seen || !isRecord(entry.consumers)) continue;
    for (const [name, declared] of Object.entries(entry.consumers)) {
      const installs = seen.get(name);
      if (!installs) notes.push(`${entryLabel(entry)} names ${name}, which no longer loads a covered copy: remove it`);
      else if (declared?.install === 'runtime' && !installs.has('runtime')) {
        notes.push(`${entryLabel(entry)} says ${name} installs at runtime; it now installs for development only`);
      }
    }
  }

  return { failures: [...new Set(failures)], notes: [...new Set(notes)] };
}

module.exports = {
  BASELINE,
  INSTALLS,
  JUSTIFICATIONS,
  RANK,
  REVIEW_HORIZON_DAYS,
  ROOT_CONSUMER,
  acceptanceProblems,
  advisoriesOf,
  advisoryId,
  consumersOf,
  describe,
  judgeAdvisories,
};
