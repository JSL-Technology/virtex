#!/usr/bin/env node
/**
 * Whether a version may be published (audit 2026-12-18, R-04).
 *
 * A `v*` tag publishes the images customers run, and nothing looked at the tag: any commit of any
 * branch, red or never tested, with any number, would have been built, signed and published. This is
 * the first job of .github/workflows/release.yml, and nothing is built until it passes:
 *
 *   - the tag is a SemVer version, and the one package.json states;
 *   - CHANGELOG.md has a dated section for it that says something;
 *   - what an earlier version left unused is gone (tools/db/awaiting-removal.json): the version that
 *     needed it is no longer the one to go back to;
 *   - the tag is annotated and its signature verified by GitHub;
 *   - its commit is on `main`, and «CI required» was green on it, reported by GitHub Actions.
 *
 *   node tools/ci/release-check.mjs vX.Y.Z            # before tagging: the first three, on this tree
 *   node tools/ci/release-check.mjs vX.Y.Z --tagged   # after: all of them (GITHUB_REPOSITORY, GH_TOKEN)
 *
 * With `--notes FILE` it writes the section of the changelog there: the text of the GitHub release.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const REQUIRED_CHECK = 'CI required';
const GITHUB_ACTIONS_APP = 15368;
const MIGRATIONS = 'apps/backend/api/src/app/database/migrations';
const AWAITING_REMOVAL = 'tools/db/awaiting-removal.json';

/** The version a tag names, or null. SemVer 2.0.0 without build metadata, which an image tag cannot carry. */
export function versionOf(tag) {
  const number = '(?:0|[1-9]\\d*)';
  const identifier = `(?:${number}|\\d*[a-zA-Z-][0-9a-zA-Z-]*)`;
  return new RegExp(`^v(${number}\\.${number}\\.${number}(?:-${identifier}(?:\\.${identifier})*)?)$`).exec(tag)?.[1] ?? null;
}

export const isPrerelease = (version) => version.includes('-');

/** The section of the changelog a version has: its date and its text. */
export function changelogSection(changelog, version) {
  const lines = changelog.split('\n');
  const heading = /^## \[([^\]]+)\](?: - (.*))?$/;
  const at = lines.findIndex((line) => heading.exec(line.trimEnd())?.[1] === version);
  if (at < 0) return null;
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((line) => line.startsWith('## '));
  return {
    date: heading.exec(lines[at].trimEnd())[2] ?? null,
    notes: (end < 0 ? rest : rest.slice(0, end)).join('\n').trim(),
  };
}

const isDay = (text) => /^\d{4}-\d{2}-\d{2}$/.test(text ?? '') && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text);

/** What the tree itself says about publishing this tag. `shippedBefore` tells whether an earlier version had a migration, or had already left a variable unused. */
export function treeProblems({ tag, packageVersion, changelog, awaitingRemoval, shippedBefore }) {
  const version = versionOf(tag);
  if (!version) return [`«${tag}» is not a version: vMAJOR.MINOR.PATCH, or vMAJOR.MINOR.PATCH-pre.1`];
  const problems = [];
  if (packageVersion !== version) problems.push(`package.json states ${packageVersion}, not ${version}`);
  const section = changelogSection(changelog, version);
  if (!section) problems.push(`CHANGELOG.md has no section «## [${version}] - YYYY-MM-DD»`);
  else {
    if (!isDay(section.date)) problems.push(`the section of ${version} in CHANGELOG.md has no date`);
    if (!/^\s*[-*] \S/m.test(section.notes)) problems.push(`the section of ${version} in CHANGELOG.md lists no change`);
  }
  for (const { what, leftUnusedBy } of awaitingRemoval) {
    if (shippedBefore(leftUnusedBy)) problems.push(`an earlier version already left it unused, and it is still there: ${what}`);
  }
  return problems;
}

/** What GitHub says about the tag and the commit it names. */
export function publishedProblems({ object, tagObject, onMain, checkRuns }) {
  const problems = [];
  if (object.type !== 'tag') problems.push('the tag is not annotated: `git tag -s` creates a signed one');
  else if (tagObject?.verification?.verified !== true) {
    problems.push(`GitHub does not verify the signature of the tag (${tagObject?.verification?.reason ?? 'unsigned'})`);
  }
  if (!onMain) problems.push('its commit is not on main');
  const runs = checkRuns
    .filter((run) => run.name === REQUIRED_CHECK && run.app?.id === GITHUB_ACTIONS_APP)
    .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
  if (!runs.length) problems.push(`«${REQUIRED_CHECK}» never ran on its commit`);
  else if (runs[0].status !== 'completed' || runs[0].conclusion !== 'success') {
    problems.push(`«${REQUIRED_CHECK}» is ${runs[0].conclusion ?? runs[0].status} on its commit`);
  }
  return problems;
}

// ── Reading ──────────────────────────────────────────────────────────────────────────────────

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const succeeds = (...args) => {
  try {
    git(...args);
    return true;
  } catch {
    return false;
  }
};
const gh = (path) => JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8' }));
const read = (file) => readFileSync(join(root, file), 'utf8');

/** Final versions published before the one on this commit. */
function earlierVersions(tag) {
  return git('tag', '--list', 'v*', '--merged', 'HEAD').split('\n').filter((other) => other && other !== tag && versionOf(other) && !isPrerelease(versionOf(other)));
}

function fromGitHub(repo, tag) {
  const { object } = gh(`repos/${repo}/git/ref/tags/${tag}`);
  const tagObject = object.type === 'tag' ? gh(`repos/${repo}/git/tags/${object.sha}`) : null;
  const commit = tagObject?.object.sha ?? object.sha;
  return {
    object,
    tagObject,
    onMain: succeeds('merge-base', '--is-ancestor', commit, 'origin/main'),
    checkRuns: gh(`repos/${repo}/commits/${commit}/check-runs?check_name=${encodeURIComponent(REQUIRED_CHECK)}&per_page=100`).check_runs,
  };
}

function main() {
  const args = process.argv.slice(2);
  const notesAt = args.indexOf('--notes');
  const notes = notesAt >= 0 ? args.splice(notesAt, 2)[1] : null;
  const tagged = args.includes('--tagged');
  const [tag] = args.filter((arg) => !arg.startsWith('--'));
  if (!tag) throw new Error('usage: release-check.mjs vX.Y.Z [--tagged] [--notes FILE]');

  const earlier = earlierVersions(tag);
  const { objects, variables } = JSON.parse(read(AWAITING_REMOVAL));
  const changelog = read('CHANGELOG.md');
  const problems = treeProblems({
    tag,
    packageVersion: JSON.parse(read('package.json')).version,
    changelog,
    awaitingRemoval: [...objects, ...variables.map(({ name }) => ({ what: `the variable ${name}`, leftUnusedBy: name }))],
    shippedBefore: (leftUnusedBy) =>
      earlier.some(
        (version) =>
          succeeds('cat-file', '-e', `${version}:${MIGRATIONS}/${leftUnusedBy}.ts`) ||
          succeeds('grep', '-qF', `"name": "${leftUnusedBy}"`, version, '--', AWAITING_REMOVAL),
      ),
  });
  if (tagged) problems.push(...publishedProblems(fromGitHub(process.env.GITHUB_REPOSITORY, tag)));

  for (const problem of problems) console.error(`✗ ${problem}`);
  if (problems.length) {
    console.error(`\n${tag} is not published. Procedure: docs/operacion/releases-y-reversion.md`);
    process.exit(1);
  }
  if (notes) writeFileSync(notes, `${changelogSection(changelog, versionOf(tag)).notes}\n`);
  console.log(`✓ ${tag} ${tagged ? 'may be published' : 'may be tagged once CI required is green on main'}.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
