// Each way a version could be published that should not be (audit 2026-12-18, R-04).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { changelogSection, isPrerelease, publishedProblems, treeProblems, versionOf } from './release-check.mjs';

const CHANGELOG = `# Changelog

## [Sin publicar]

### Añadido
- Algo por venir.

## [1.4.0] - 2027-01-15

### Corregido
- Una cosa.

## [1.3.0] - 2026-12-30
- Otra.
`;

const tree = (over = {}) => ({
  tag: 'v1.4.0',
  packageVersion: '1.4.0',
  changelog: CHANGELOG,
  awaitingRemoval: [{ what: 'products."costingMethod"', leftUnusedBy: '1790133800000-OneCostingMethod' }],
  shippedBefore: () => false,
  ...over,
});
const run = (over = {}) => ({ name: 'CI required', app: { id: 15368 }, status: 'completed', conclusion: 'success', started_at: '2027-01-15T10:00:00Z', ...over });
const github = (over = {}) => ({
  object: { type: 'tag', sha: 'a' },
  tagObject: { object: { sha: 'b' }, verification: { verified: true, reason: 'valid' } },
  onMain: true,
  checkRuns: [run()],
  ...over,
});

test('a version is SemVer, with a v in front', () => {
  for (const [tag, version] of [['v1.0.0', '1.0.0'], ['v0.12.3', '0.12.3'], ['v2.0.0-rc.1', '2.0.0-rc.1']]) assert.equal(versionOf(tag), version);
  for (const tag of ['1.0.0', 'v1.0', 'v01.0.0', 'v1.0.0-', 'v1.0.0-01', 'v1.0.0+build', 'v1.0.0\n', 'version', 'desktop-v1.0.0', '']) assert.equal(versionOf(tag), null, tag);
  assert.equal(isPrerelease('2.0.0-rc.1'), true);
  assert.equal(isPrerelease('2.0.0'), false);
});

test('the notes of a version are its own section, no more', () => {
  assert.deepEqual(changelogSection(CHANGELOG, '1.4.0'), { date: '2027-01-15', notes: '### Corregido\n- Una cosa.' });
  assert.deepEqual(changelogSection(CHANGELOG, '1.3.0'), { date: '2026-12-30', notes: '- Otra.' });
  // «1.4.0» is not «1.4.0-rc.1», nor a part of «11.4.0».
  assert.equal(changelogSection(CHANGELOG, '1.4'), null);
});

test('a version ready to publish passes', () => {
  assert.deepEqual(treeProblems(tree()), []);
  assert.deepEqual(publishedProblems(github()), []);
});

const refusedByTree = {
  'a tag that is not a version': [{ tag: 'v1.4' }, /not a version/],
  'another version in package.json': [{ packageVersion: '0.0.0' }, /package\.json states 0\.0\.0/],
  'no section in the changelog': [{ tag: 'v1.5.0', packageVersion: '1.5.0' }, /no section/],
  'a section without a date': [{ changelog: CHANGELOG.replace(' - 2027-01-15', '') }, /no date/],
  'a date that does not exist': [{ changelog: CHANGELOG.replace('2027-01-15', '2027-02-30') }, /no date/],
  'a section that says nothing': [{ changelog: CHANGELOG.replace('- Una cosa.', '') }, /lists no change/],
  'something an earlier version already left unused': [{ shippedBefore: (migration) => migration.startsWith('1790133800000') }, /costingMethod/],
};
for (const [name, [over, message]] of Object.entries(refusedByTree)) {
  test(`refuses: ${name}`, () => assert.match(treeProblems(tree(over)).join(), message));
}

const refusedByGitHub = {
  'a lightweight tag': [{ object: { type: 'commit', sha: 'b' }, tagObject: null }, /not annotated/],
  'an unsigned tag': [{ tagObject: { object: { sha: 'b' }, verification: { verified: false, reason: 'unsigned' } } }, /unsigned/],
  'a commit of another branch': [{ onMain: false }, /not on main/],
  'a commit CI never saw': [{ checkRuns: [] }, /never ran/],
  'a red commit': [{ checkRuns: [run({ conclusion: 'failure' })] }, /is failure/],
  'a commit CI is still checking': [{ checkRuns: [run({ status: 'in_progress', conclusion: null })] }, /is in_progress/],
  'a commit whose last run is red': [{ checkRuns: [run(), run({ conclusion: 'cancelled', started_at: '2027-01-15T11:00:00Z' })] }, /is cancelled/],
  'a green check another app reported': [{ checkRuns: [run({ app: { id: 1 } })] }, /never ran/],
};
for (const [name, [over, message]] of Object.entries(refusedByGitHub)) {
  test(`refuses: ${name}`, () => assert.match(publishedProblems(github(over)).join(), message));
}

test('every entry awaiting removal names the migration that left it unused', () => {
  const { objects, variables } = JSON.parse(readFileSync(new URL('../db/awaiting-removal.json', import.meta.url), 'utf8'));
  for (const { name, why } of variables) assert.ok(/^[A-Z][A-Z0-9_]+$/.test(name) && why);
  for (const { leftUnusedBy, what, why } of objects) {
    assert.ok(what && why);
    readFileSync(new URL(`../../apps/backend/api/src/app/database/migrations/${leftUnusedBy}.ts`, import.meta.url));
  }
});
