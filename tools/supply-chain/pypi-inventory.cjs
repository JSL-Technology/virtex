'use strict';
/**
 * The PyPI side of the dependency-advisory gate.
 *
 * A Python service pins its dependencies in a lockfile compiled by uv (`uv pip compile`): one
 * `name==version` line per package, every package pinned, with `# via` comments that name what
 * requires each one. parseRequirementsLock() reads it, strictly: a line it cannot read is a
 * problem, never skipped, because a package the gate does not see is a package nobody judges.
 * The gate asks OSV (osv-client.cjs), which matches each pinned version against the affected ranges
 * of every PyPI advisory, and pypiCopies() turns the answer into the copies the policy judges
 * (advisory-policy.cjs).
 *
 * OSV returns one record per database, and an issue usually has three: a GitHub advisory (GHSA), a
 * PyPA advisory (PYSEC) and a CVE, each naming the others as aliases. Here they are one advisory,
 * named by its GHSA identifier, as npm names it, or by its PYSEC identifier when GitHub has none.
 * Its severity is GitHub's rating, the one npm reports too, so that both ecosystems are judged on
 * one scale. An advisory nobody has rated carries no severity, and the policy judges it as a
 * critical; a malicious-package report (MAL) is critical.
 */
const { GHSA, PYSEC, RANK, ROOT_CONSUMER } = require('./advisory-policy.cjs');

/** PEP 503: the form in which pip and the package indexes compare names. */
const normalizeName = (name) => name.toLowerCase().replace(/[-_.]+/g, '-');

const REQUIREMENT = /^([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)(?:\[[^\]]*\])?==([^\s;\\#]+)\s*(?:;\s*([^\\#]*?))?\s*(\\)?$/;
const INLINE_VIA = /^(.*?)\s+#\s*via\s+(\S.*)$/;
const PROJECT_FILE = /^.+ \((pyproject\.toml|setup\.cfg|setup\.py)\)$/;
const HASH_CONTINUATION = /^\s+--hash=\S+(\s+\\)?$/;
/** Options a compiled lock may carry about where pip downloads from. They name no package. */
const PIP_OPTION = /^--(index-url|extra-index-url|find-links|trusted-host|no-index|no-binary|only-binary|prefer-binary|require-hashes|pre)(\s|=|$)/;

/** A `# via` entry: a package, or the project itself (`name (pyproject.toml)`, `-r file`). */
function viaName(entry) {
  const text = entry.trim();
  if (PROJECT_FILE.test(text) || /^-[rc]\s/.test(text)) return ROOT_CONSUMER;
  return normalizeName(text.replace(/\[[^\]]*\]$/, ''));
}

/**
 * Reads a lockfile compiled by `uv pip compile` (or pip-compile), with either annotation style.
 *
 * @param {string} text
 * @param {string} file  the lockfile's path, for messages
 * @returns {{ packages: { name: string, version: string, marker: string | null, via: string[], line: number }[], problems: string[] }}
 *   `via` holds normalized package names, and ROOT_CONSUMER for the project itself.
 */
function parseRequirementsLock(text, file) {
  const packages = [];
  const problems = [];
  const firstLine = new Map();
  let current = null; // the package whose annotations are being read
  let viaOpen = false; // inside a multi-line `# via` block
  let continued = false; // the previous line ended with a backslash: hashes follow

  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.replace(/\s+$/, '');
    const at = `${file}:${index + 1}`;
    if (continued) {
      continued = line.endsWith('\\');
      if (!HASH_CONTINUATION.test(line)) problems.push(`${at}: expected a --hash continuation, found "${line.trim()}"`);
      return;
    }
    if (line === '') {
      viaOpen = false;
      return;
    }
    const comment = /^(\s*)#(.*)$/.exec(line);
    if (comment) {
      const [, indent, body] = comment;
      const via = /^\s*via(?:\s+(\S.*))?$/.exec(body);
      if (indent && current && via) {
        if (via[1]) current.via.push(viaName(via[1]));
        viaOpen = !via[1];
      } else if (indent && current && viaOpen && /^\s+\S/.test(body)) {
        current.via.push(viaName(body));
      } else {
        viaOpen = false; // the header, or a note
      }
      return;
    }
    viaOpen = false;
    if (PIP_OPTION.test(line)) {
      current = null;
      return;
    }
    const inline = INLINE_VIA.exec(line);
    const requirement = REQUIREMENT.exec(inline ? inline[1] : line);
    if (!requirement) {
      problems.push(`${at}: "${line.trim()}" is not a pinned requirement (name==version), so no advisory can be matched against it`);
      current = null;
      return;
    }
    const [, rawName, version, marker, backslash] = requirement;
    const name = normalizeName(rawName);
    if (firstLine.has(name)) problems.push(`${at}: ${name} is pinned twice (first on line ${firstLine.get(name)})`);
    else firstLine.set(name, index + 1);
    current = { name, version, marker: marker || null, via: inline ? inline[2].split(',').map(viaName) : [], line: index + 1 };
    packages.push(current);
    continued = Boolean(backslash);
  });

  for (const pkg of packages) {
    pkg.via = [...new Set(pkg.via)];
    if (pkg.via.length === 0) {
      problems.push(`${file}:${pkg.line}: ${pkg.name} has no "# via" annotation, so nothing says what loads it; compile the lock with annotations (uv's default)`);
    }
  }
  return { packages, problems };
}

const SEVERITY = { LOW: 'low', MODERATE: 'moderate', MEDIUM: 'moderate', HIGH: 'high', CRITICAL: 'critical' };

/**
 * One advisory per issue: OSV's records for one pinned version, grouped by their aliases.
 *
 * @param {object[]} records  OSV records (https://osv.dev /v1/vulns/{id}) covering the version
 * @returns {{ id: string, aliases: string[], severity: string | null, title: string, url: string }[]}
 *   `severity` is the highest rating in the group, "critical" for a malicious package, and null
 *   when nobody has rated it.
 */
function osvAdvisories(records) {
  const withdrawn = new Set(records.filter((record) => record.withdrawn).map((record) => record.id));
  const live = records.filter((record) => !record.withdrawn);

  const parent = new Map();
  const find = (id) => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root);
    parent.set(id, root);
    return root;
  };
  const union = (a, b) => {
    for (const id of [a, b]) if (!parent.has(id)) parent.set(id, id);
    const [ra, rb] = [find(a), find(b)];
    if (ra !== rb) parent.set(ra, rb);
  };
  for (const record of live) {
    union(record.id, record.id);
    for (const alias of record.aliases ?? []) if (!withdrawn.has(alias)) union(record.id, alias);
  }
  const groups = new Map();
  for (const record of live) {
    const root = find(record.id);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(record);
  }

  return [...groups.values()]
    .map((group) => {
      const ids = [...new Set(group.flatMap((record) => [record.id, ...(record.aliases ?? [])]))].filter((id) => !withdrawn.has(id)).sort();
      const id = ids.find((x) => GHSA.test(x)) ?? ids.find((x) => PYSEC.test(x)) ?? group.map((record) => record.id).sort()[0];
      const named = group.find((record) => record.id === id) ?? group[0];
      const malicious = group.some((record) => record.id.startsWith('MAL-'));
      const rated = group.map((record) => SEVERITY[String(record.database_specific?.severity ?? '').toUpperCase()]).filter(Boolean);
      const worst = rated.length === 0 ? null : rated.reduce((a, b) => (RANK[b] > RANK[a] ? b : a));
      return {
        id,
        aliases: ids.filter((x) => x !== id),
        severity: malicious ? 'critical' : worst,
        title: `${named.summary || id}${malicious ? ' (reported as a malicious package)' : ''}`,
        url: GHSA.test(id) ? `https://github.com/advisories/${id}` : `https://osv.dev/vulnerability/${id}`,
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * @param {object} lock                       parseRequirementsLock() output for one lockfile
 * @param {object} where
 * @param {string} where.file                 the lockfile, relative to the repository root
 * @param {string} where.project              the project file its `(pyproject.toml)` entries mean
 * @param {'development' | 'runtime'} where.install  where everything the lockfile pins is installed
 * @param {Map<string, object[]>} recordsByPackage   normalized name → OSV records covering its pin
 * @returns {object[]} the vulnerable copies, as advisory-policy.cjs judges them
 */
function pypiCopies(lock, { file, project, install }, recordsByPackage) {
  const copies = [];
  for (const pkg of lock.packages) {
    const advisories = osvAdvisories(recordsByPackage.get(pkg.name) ?? []);
    if (advisories.length === 0) continue;
    copies.push({
      ecosystem: 'PyPI',
      name: pkg.name,
      version: pkg.version,
      location: file,
      consumers: pkg.via.map((name) => ({ name, location: name === ROOT_CONSUMER ? project : file, install })),
      advisories: advisories.map(({ id, severity, title, url }) => ({ id, severity, title, url })),
    });
  }
  return copies;
}

module.exports = { normalizeName, osvAdvisories, parseRequirementsLock, pypiCopies };
