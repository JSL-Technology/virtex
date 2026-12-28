#!/usr/bin/env node
/**
 * One version of each thing the product runs on, and nobody says another.
 *
 * CI tested against `redis:7`, which had moved on to 7.4, while production runs Amazon's 7.1, whose
 * open equivalent is 7.0: a command production does not have would have passed every test. The
 * deployment guide asked for Node 20 with `.nvmrc` at 22 (audit 2026-12-27, FU-27).
 *
 * Who states each version:
 *
 *   Node                `.nvmrc`
 *   PostgreSQL, Redis   `deploy/versions.json`. Amazon numbers its Redis its own way, so its number
 *                       (`elasticacheForRedis`) and the open one it is compatible with (`redis`) go together.
 *   Python              `ARG PYTHON_VERSION` of `apps/ai-engine/Dockerfile` (see `verify:ai-engine-image`)
 *   VIRTEX              `package.json`, the platform; `apps/desktop/package.json`, the program people
 *                       install, which is released apart (docs/desktop-release.md). No other package has one.
 *
 * What can read its owner does (Terraform, `node-version-file`). A workflow's services, a Dockerfile's
 * default and a guide cannot, and repeat it: here each repetition is compared with the owner. One that
 * says less («Redis 7») agrees when what it says is so; one that says «or later» («17+») is about
 * something else, and is not read.
 *
 *     npm run verify:toolchain-versions
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HISTORICAL } from '../docs/cited-paths.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const NUMBER = String.raw`(\d+(?:\.\d+)*)(?![\d+]|\.\d)`;

/** A product by its name, in a sentence («Redis 7») or in a table of its own («| Redis | 7 |»). */
const named = (name) => [`\\b${name} ${NUMBER}`, `^\\| ${name} \\| ${NUMBER}`];

/** How each product is written where its version is repeated. The number is the first group. */
const MENTIONS = {
  node: [`\\bnode:${NUMBER}`, `\\bNODE_VERSION=${NUMBER}`, `"node": "${NUMBER}`, ...named('Node(?:\\.js)?')],
  postgres: [`\\bpgvector:pg${NUMBER}`, `\\bpostgres:${NUMBER}`, `\\bpostgresql-${NUMBER}`, ...named('Postgre(?:s|SQL)')],
  redis: [`\\bredis:${NUMBER}`, ...named('Redis')],
  python: [`\\bpython:${NUMBER}`, `--python-version ${NUMBER}`, ...named('Python')],
};

/** Written by hand where the owner can be read. */
const READABLE = [
  { path: /\.tf$/, pattern: /\bengine_version\s*=\s*"\d/, instead: 'jsondecode(file(…/deploy/versions.json))' },
  { path: /^\.github\/workflows\//, pattern: /\bnode-version:\s*['"]?\d/, instead: 'node-version-file: .nvmrc' },
];

/** Guide tables pad their cells: one space is as good as ten. */
const flat = (line) => line.replace(/\s+/g, ' ');

export function agrees(said, stated) {
  const owner = stated.split('.');
  return said.split('.').every((part, at) => part === (owner[at] ?? '0'));
}

/** What `text` says of a version that its owner does not. */
export function disagreements(path, text, versions) {
  const found = [];
  text.split('\n').forEach((line, index) => {
    for (const [product, patterns] of Object.entries(MENTIONS)) {
      for (const pattern of patterns) {
        for (const [, said] of flat(line).matchAll(new RegExp(pattern, 'g'))) {
          if (!agrees(said, versions[product])) found.push({ path, line: index + 1, problem: `says ${product} ${said}, and it is ${versions[product]}` });
        }
      }
    }
    for (const { path: where, pattern, instead } of READABLE) {
      if (where.test(path) && pattern.test(line)) found.push({ path, line: index + 1, problem: `writes a version it can read: ${instead}` });
    }
  });
  return found;
}

const read = (path) => readFileSync(join(ROOT, path), 'utf8');

export function statedVersions() {
  const { postgres, redis } = JSON.parse(read('deploy/versions.json'));
  const python = /^ARG PYTHON_VERSION=(\S+)$/m.exec(read('apps/ai-engine/Dockerfile'))?.[1];
  const versions = { node: read('.nvmrc').trim().replace(/^v/, ''), postgres, redis, python };
  for (const [product, version] of Object.entries(versions)) {
    if (!/^\d+(\.\d+)*$/.test(version ?? '')) throw new Error(`Nobody states the version of ${product} (got ${version}).`);
  }
  return versions;
}

/** Where versions are repeated: what builds, tests, deploys or explains the product. */
const speaks = (path) =>
  /(?:^|\/)Dockerfile$|\.(?:ya?ml|sh|tf|hcl|md)$|(?:^|\/)package\.json$|^apps\/ai-engine\/requirements\.lock$/.test(path) &&
  !HISTORICAL.some(({ path: old }) => old.test(path));

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const versions = statedVersions();
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 })
    .split('\n')
    .filter((path) => path && speaks(path) && existsSync(join(ROOT, path)));
  const found = files.flatMap((path) => disagreements(path, read(path), versions));
  for (const path of files.filter((file) => /(?:^|\/)package\.json$/.test(file) && !['package.json', 'apps/desktop/package.json'].includes(file))) {
    if (JSON.parse(read(path)).version) found.push({ path, line: 1, problem: 'has a version of its own, and nobody releases it apart' });
  }
  if (found.length) {
    console.error(`✗ ${found.length} place(s) give another version:\n`);
    for (const { path, line, problem } of found) console.error(`  ${path}:${line} ${problem}`);
    console.error('\nWho states each one is in the heading of tools/verify/toolchain-versions.mjs.');
    process.exit(1);
  }
  console.log(`✓ ${files.length} files read: ${Object.entries(versions).map((pair) => pair.join(' ')).join(', ')} everywhere.`);
}
