#!/usr/bin/env node
/**
 * Fails the build when a client and the API disagree on what travels between them.
 *
 * ## Why this exists
 *
 * The browser and the till declare by hand what each route answers. Nothing made that agree with the
 * server: 83 fields where the client expected a closed list and the server declared any text, and 10
 * where the server could send a value the client had never heard of. The assistant's panel showed a
 * code in brackets while a draft was being created (audit 2026-12-27, FU-01).
 *
 * ## How it fails
 *
 *  - **The values of a closed list** must agree, with no exception but the ones named here with their
 *    reason. The list is declared once, in `libs/shared/types/src/lib/contracts`.
 *  - **The rest** —a field that never comes, one that may be null, one the server refuses— is a
 *    ratchet: `wire-contracts.baseline.json` names each known difference, and a new one fails. One
 *    that is gone must leave the file, which `--update` does; it never adds.
 *
 * `--report` prints every difference with both files and lines, and does not fail.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareWithApi, openApi } from './support/wire-contracts.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const BASELINE = join(HERE, 'wire-contracts.baseline.json');
const APPS = ['apps/core/client-web', 'apps/pos'];

/** What each kind of difference means. The first three are the values of a closed list. */
const KINDS = {
  'list-only-in-client': 'the client expects one of a few values and the server declares any text',
  'unknown-value': 'the server can send a value the client does not know',
  'value-never-sent': 'the client expects a value the server never sends',
  'other-type': 'the server sends one kind of value and the client expects another',
  'may-be-null': 'the server can send null and the client does not say so',
  'may-be-missing': 'the server may leave it out and the client does not say so',
  'field-not-sent': 'the client reads a field the server does not send',
  'optional-field-not-sent': 'the client declares an optional field the server does not send',
  'server-answers-nothing': 'the client expects an answer and the server gives none',
  'client-untyped': 'the client does not say what it expects',
  'server-untyped': 'the server does not say what it answers',
  'field-refused': 'the client sends a field the server refuses',
  'required-not-sent': 'the server requires a field the client does not send',
  'required-sent-as-optional': 'the server requires a field the client may leave out',
};
const CLOSED_LISTS = new Set(['list-only-in-client', 'unknown-value', 'value-never-sent']);

const LIBRARY = 'the types are those of the WebAuthn library, on each side';
const ACCOUNTING = 'in the Accounting work';
/** Routes whose closed lists do not agree yet, or cannot, and why. One that agrees must go. */
const EXEMPT = {
  'GET /auth/webauthn/register/options': LIBRARY,
  'POST /auth/webauthn/login/options': LIBRARY,
  'GET /fixed-assets/tax-depreciation': ACCOUNTING,
  'GET /chart-of-accounts': ACCOUNTING,
  'POST /chart-of-accounts': ACCOUNTING,
  'GET /chart-of-accounts/:id': ACCOUNTING,
  'PATCH /chart-of-accounts/:id': ACCOUNTING,
  'GET /journal-entries': ACCOUNTING,
  'POST /journal-entries': ACCOUNTING,
  'GET /journal-entries/:id': ACCOUNTING,
  'PATCH /journal-entries/:id': ACCOUNTING,
  'GET /compliance/returns': ACCOUNTING,
};

const report = process.argv.includes('--report');
const update = process.argv.includes('--update');
const api = openApi(ROOT);
const known = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : null;
const failures = [];
const unusedExemptions = new Set(Object.keys(EXEMPT));
const found = {};
const summary = [];

for (const app of APPS) {
  const { calls, pairs } = compareWithApi(ROOT, api, app);
  if (pairs.length === 0) failures.push(`${app}: none of its ${calls} calls was joined with a route.`);
  const accepted = new Set(known?.[app] ?? []);
  const seen = new Set();
  for (const pair of pairs) {
    for (const { kind, where, server, client } of pair.problems) {
      const difference = `${pair.route} · ${kind} · ${where || '(the whole answer)'}`;
      const sides = server.length || client.length ? ` [server: ${server.join(', ')}; client: ${client.join(', ')}]` : '';
      if (report) console.log(`${difference}${sides}\n    ${pair.client}\n    ${pair.server}`);
      if (CLOSED_LISTS.has(kind)) {
        if (EXEMPT[pair.route]) unusedExemptions.delete(pair.route);
        else failures.push(`${pair.client} ${difference}: ${KINDS[kind]}${sides}. Declare the list in libs/shared/types/src/lib/contracts and use it on both sides (${pair.server}).`);
        continue;
      }
      seen.add(difference);
      if (known && !accepted.has(difference)) failures.push(`${pair.client} ${difference}: ${KINDS[kind]}${sides} (${pair.server}).`);
    }
  }
  const gone = [...accepted].filter((difference) => !seen.has(difference));
  if (gone.length && !update) failures.push(`${app}: ${gone.length} known difference(s) are corrected. Run «npm run verify:wire-contracts -- --update» to take them off:\n    ${gone.slice(0, 20).join('\n    ')}`);
  found[app] = [...seen].filter((difference) => !known || accepted.has(difference)).sort();
  summary.push(`  ${app}: ${pairs.length} answers compared, ${seen.size} known difference(s) to correct`);
}
for (const route of unusedExemptions) failures.push(`${route} agrees now: take it off EXEMPT.`);

if (report) process.exit(0);
if (update || !known) writeFileSync(BASELINE, `${JSON.stringify(found, null, 2)}\n`);
if (failures.length) {
  console.error(`Wire contracts: ${failures.length} place(s) where a client and the API disagree.\n`);
  for (const failure of [...new Set(failures)]) console.error(`  ${failure}`);
  process.exit(1);
}
console.log(`Wire contracts: every closed list means the same on both sides.\n${summary.join('\n')}`);
