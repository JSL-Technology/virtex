#!/usr/bin/env node
/**
 * Fail CI when the desktop shell ships, or is built with, a known vulnerability.
 *
 *     node tools/desktop/audit-gate.mjs
 *
 * Three rules, from apps/desktop/security-baseline.json:
 *
 *   1. The installed Electron is at least `minimumElectron` and belongs to one of the newest
 *      `supportedElectronMajors` majors (Electron supports the latest three; an older major
 *      receives no security fixes at all, whatever npm says about it).
 *   2. The application's own runtime dependencies (apps/desktop/package-lock.json — what goes into
 *      the installer) have no advisory of any severity.
 *   3. Electron itself has no advisory of any severity. No acceptance applies to it.
 *
 * The build tooling (electron-builder and everything it loads) lives in the monorepo's locked
 * tree, and is judged with the rest of it by tools/supply-chain/advisory-gate.mjs, against the
 * acceptances in tools/supply-chain/accepted-advisories.json: one policy and one baseline for every
 * copy, whoever loads it. A release runs both gates.
 *
 * Every rule judges installed copies, not package names: `:vuln` checks each copy's own version
 * against each advisory's range, in the locked tree, so the answer does not depend on which
 * optional, platform-specific packages this machine happened to install.
 *
 * The rules themselves live in supply-chain-policy.cjs, where they are tested without a registry
 * (apps/desktop/supply-chain-policy.test.js). Advisories come from the registry; with no network
 * this script fails rather than passing silently.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DESKTOP = join(ROOT, 'apps/desktop');
const baseline = JSON.parse(readFileSync(join(DESKTOP, 'security-baseline.json'), 'utf8'));
const { compareVersions } = require(join(DESKTOP, 'src/release-verification.js'));
const { judgeElectron, judgeInstaller } = require('./supply-chain-policy.cjs');

const failures = [];
const firstLine = (error) => error.message.split('\n')[0];

// ── 1. Electron version ───────────────────────────────────────────────────────────────────────────
const installed = JSON.parse(readFileSync(join(ROOT, 'node_modules/electron/package.json'), 'utf8')).version;
if (compareVersions(installed, baseline.minimumElectron) < 0) {
  failures.push(`electron ${installed} is below the security baseline ${baseline.minimumElectron}`);
}
let latestMajor = null;
try {
  const tag = execFileSync('npm', ['view', 'electron', 'dist-tags.latest'], { cwd: ROOT, encoding: 'utf8' }).trim();
  latestMajor = Number(tag.split('.')[0]);
} catch (error) {
  failures.push(`could not read the latest Electron release from the registry (${firstLine(error)})`);
}
if (latestMajor !== null && Number(installed.split('.')[0]) <= latestMajor - baseline.supportedElectronMajors) {
  failures.push(
    `electron ${installed} is outside the ${baseline.supportedElectronMajors} supported majors (latest is ${latestMajor}): it no longer receives security fixes`,
  );
}

/** `npm query` over the locked tree of the project in `cwd`. */
function query(selector, cwd) {
  const out = execFileSync('npm', ['query', selector, '--package-lock-only'], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  return JSON.parse(out);
}

// ── 2. The installer's runtime dependencies ───────────────────────────────────────────────────────
try {
  failures.push(...judgeInstaller(query(':vuln', DESKTOP)));
} catch (error) {
  failures.push(`could not read the installer's advisories (${firstLine(error)})`);
}

// ── 3. Electron itself ────────────────────────────────────────────────────────────────────────────
try {
  failures.push(...judgeElectron(query('[name=electron]:vuln', ROOT)));
} catch (error) {
  failures.push(`could not read Electron's advisories (${firstLine(error)})`);
}

if (failures.length) {
  for (const failure of failures) console.error(`✗ ${failure}`);
  process.exit(1);
}
console.log(
  `✓ desktop supply chain: electron ${installed} (baseline ${baseline.minimumElectron}) has no advisory, installer runtime dependencies clean; the build tooling is judged by verify:dependency-advisories`,
);
