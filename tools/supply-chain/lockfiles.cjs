'use strict';
/**
 * Every dependency lockfile in the repository, and the gate that judges its advisories.
 *
 * verify:dependency-advisories fails on a tracked lockfile that is not listed here, so a service
 * added with a lockfile of its own is judged from the day it is added, or the build says that
 * nothing judges it. An entry whose file is gone fails too, so the list cannot drift.
 */

/**
 * `install` says where what the lockfile pins ends up: "runtime" when it is installed where the
 * product runs. For npm the gate reads it per package from the lockfile instead.
 */
const LOCKFILES = [
  {
    file: 'package-lock.json',
    ecosystem: 'npm',
    judgedBy: 'tools/supply-chain/advisory-gate.mjs',
    note: 'the API, the web clients, the build and the development tools',
  },
  {
    file: 'apps/desktop/package-lock.json',
    ecosystem: 'npm',
    judgedBy: 'tools/desktop/audit-gate.mjs',
    note: 'what the desktop installer ships, which admits no advisory at all',
  },
  {
    file: 'apps/ai-engine/requirements.lock',
    ecosystem: 'PyPI',
    judgedBy: 'tools/supply-chain/advisory-gate.mjs',
    project: 'apps/ai-engine/pyproject.toml',
    install: 'runtime',
    note: 'apps/ai-engine/Dockerfile installs it whole into the worker image, its test tools included',
  },
];

/** File names of the lockfiles of the package managers in common use. */
const LOCKFILE_NAME =
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|uv\.lock|poetry\.lock|Pipfile\.lock|pdm\.lock|requirements[^/]*\.(txt|lock)|constraints[^/]*\.txt|go\.sum|Cargo\.lock|Gemfile\.lock|composer\.lock|packages\.lock\.json|gradle\.lockfile|pubspec\.lock|Podfile\.lock|mix\.lock)$/;

/**
 * @param {string[]} trackedFiles  `git ls-files` output
 * @returns {string[]} what is wrong between the repository's lockfiles and LOCKFILES
 */
function lockfileProblems(trackedFiles, lockfiles = LOCKFILES) {
  const listed = new Set(lockfiles.map((entry) => entry.file));
  const tracked = new Set(trackedFiles);
  const problems = [];
  for (const file of trackedFiles) {
    if (LOCKFILE_NAME.test(file) && !listed.has(file)) {
      problems.push(`${file} is a lockfile no gate judges: add it to tools/supply-chain/lockfiles.cjs with the gate that reads its advisories`);
    }
  }
  for (const entry of lockfiles) {
    if (!tracked.has(entry.file)) problems.push(`tools/supply-chain/lockfiles.cjs lists ${entry.file}, which is not in the repository: remove it`);
  }
  return problems;
}

module.exports = { LOCKFILES, LOCKFILE_NAME, lockfileProblems };
