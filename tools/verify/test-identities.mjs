#!/usr/bin/env node
/**
 * No test, example or fixture carries the tax number of a real person or company (ADR-0034).
 *
 * Fourteen registered RNC were spread over a hundred and thirty-four files — in assertions, in the
 * example the registration form shows, in the subject of a test certificate — beside cédulas nobody
 * had checked. The registry of taxpayers can now say whose each one is, so a test that made its
 * company «suspended» would have been saying it of somebody.
 *
 * Every number that would pass for a Dominican RNC or cédula has to be in a range the DGII has not
 * issued: `199` and `499` for companies, `599` for people with an RNC, `999` for cédulas
 * (`taxpayer-registry/testing/qa-registry.ts` makes them). What is exempt says why:
 *
 *  - the catalogue of Dominican banks, which is reference data about them;
 *  - a line carrying `test-identities-allow: <reason>`, for a number that is not one, or that the
 *    test has to take from the real world.
 *
 * And the published registry itself, which names three hundred thousand people, never enters the
 * repository under any of its names.
 *
 *     npm run verify:test-identities
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const SCOPE = ['apps', 'libs', 'tools'];
const EXEMPT = new Set(['apps/backend/api/src/app/treasury/reference/do-banks.ts']);
const ALLOW = /test-identities-allow:\s*\S/;
const BINARY = /\.(png|jpe?g|gif|ico|woff2?|ttf|eot|pdf|zip|p12|pfx|der|webp|mp4|wasm|lock)$/i;
const PUBLISHED_REGISTRY = /(?:DGII_?RNC|RNC_?CONTRIBUYENTES)[^/]*\.(?:zip|csv|txt)$/i;

/** Nine or eleven digits, as they are kept or as they are written; not the tail of an NCF (`B01…`, `E31…`) nor part of a longer number. */
const WRITTEN = /(?<![\dBE])(?:\d{9}|\d{11}|\d-\d{2}-\d{5}-\d|\d{3}-\d{5}-\d|\d{3}-\d{7}-\d)(?!\d)/g;

function rncDigit(digits) {
  const remainder = [7, 9, 8, 6, 5, 4, 3, 2].reduce((sum, weight, index) => sum + weight * Number(digits[index]), 0) % 11;
  return remainder === 0 ? 2 : remainder === 1 ? 1 : 11 - remainder;
}

function cedulaDigit(digits) {
  let sum = 0;
  for (let index = 0; index < 10; index++) {
    const doubled = Number(digits[index]) * (index % 2 === 1 ? 2 : 1);
    sum += doubled > 9 ? doubled - 9 : doubled;
  }
  return (10 - (sum % 10)) % 10;
}

/** Whether a number could be somebody's: it has their shape and check digit, and is in no range of the tests. */
export function couldBeSomebodys(written) {
  const digits = written.replace(/-/g, '');
  if (digits.length === 9) return /^[145]/.test(digits) && !/^[145]99/.test(digits) && rncDigit(digits) === Number(digits[8]);
  return !/^999/.test(digits) && !/^0+$/.test(digits) && cedulaDigit(digits) === Number(digits[10]);
}

/** The offences of one file, as `line  number`. */
export function offencesIn(source) {
  return source.split('\n').flatMap((line, index) =>
    ALLOW.test(line) ? [] : [...line.matchAll(WRITTEN)].filter(([written]) => couldBeSomebodys(written)).map(([written]) => ({ line: index + 1, written })),
  );
}

function main() {
  const list = (...paths) =>
    execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', ...paths], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
      .split('\n')
      .filter(Boolean);

  const published = list().filter((path) => PUBLISHED_REGISTRY.test(path));
  const offences = [];
  for (const path of list(...SCOPE)) {
    if (EXEMPT.has(path) || BINARY.test(path)) continue;
    let source;
    try {
      source = readFileSync(join(ROOT, path), 'utf8');
    } catch {
      continue; // Deleted in the working tree and still in the index.
    }
    for (const { line, written } of offencesIn(source)) offences.push(`${path}:${line}  ${written}`);
  }

  if (published.length > 0) console.error(`✗ The published registry names real people and cannot be in the repository:\n   ${published.join('\n   ')}\n`);
  if (offences.length > 0) {
    console.error(`✗ ${offences.length} number(s) that could be somebody's RNC or cédula. Use one of the test ranges (199, 499, 599, 999):\n`);
    for (const offence of offences.slice(0, 40)) console.error(`   ${offence}`);
    if (offences.length > 40) console.error(`   … and ${offences.length - 40} more`);
  }
  if (published.length > 0 || offences.length > 0) process.exit(1);
  console.log('test identities: every RNC and cédula outside the reference data is in a range nobody has.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
