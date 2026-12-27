#!/usr/bin/env node
/**
 * Fails the build when code answers on its own a question that already has an owner.
 *
 * ## Why this exists
 *
 * The audit of 27-dic-2026 found 53 questions with several answers: what the company sold, which
 * roles count in it, what a customer owes. Each copy was right the day it was written. Moving the
 * answer to one place removes the copies; this is what keeps the next one from being written.
 *
 * ## How a rule is written
 *
 * One file per question in `single-source/`, exporting:
 *
 *  - `id`, which is also the exemption: a line with another reason carries `<id>-allow` and that
 *    reason, within the three lines above it;
 *  - `owner`, what to use instead;
 *  - `roots`, the folders it reads, `tests` when it also reads the tests, and `outside`, the owner's own files;
 *  - `find(file)`, yielding `{ at, what }` for each place, or `patterns`, where a pattern is enough;
 *  - `across(files)`, for what only the whole set can tell, yielding also the `file` of the place;
 *  - `pending`, known places that somebody else is correcting. One that no longer fails must go.
 *
 * `--only=<id>` runs one of them.
 */
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ROOT, sourceFiles } from './support/source-text.mjs';

const RULES = join(dirname(fileURLToPath(import.meta.url)), 'single-source');
const only = process.argv.find((argument) => argument.startsWith('--only='))?.slice('--only='.length);

const matching = (patterns) =>
  function* (file) {
    for (const { pattern, what, use } of patterns) {
      for (const match of file.code.matchAll(pattern)) yield { at: match.index, what, use };
    }
  };

const failures = [];
const summary = [];
for (const name of readdirSync(RULES).filter((entry) => entry.endsWith('.mjs')).sort()) {
  const { rule } = await import(pathToFileURL(join(RULES, name)).href);
  if (only && rule.id !== only) continue;
  const find = rule.find ?? matching(rule.patterns);
  const pending = new Map(Object.entries(rule.pending ?? {}).map(([path]) => [path, false]));
  const judge = (file, { at, what, use }) => {
    const line = file.lineAt(at);
    if (file.allows(line, `${rule.id}-allow`)) return;
    if (pending.has(file.path)) pending.set(file.path, true);
    else failures.push(`[${rule.id}] ${file.path}:${line} ${what}. Use ${use ?? rule.owner}.`);
  };
  const read = [];
  let files = 0;
  for (const file of sourceFiles(ROOT, rule.roots, rule.extensions, { tests: rule.tests })) {
    if (rule.outside.some((outside) => outside.test(file.path))) continue;
    files += 1;
    if (rule.across) read.push(file);
    for (const place of find(file)) judge(file, place);
  }
  for (const place of rule.across?.(read) ?? []) judge(place.file, place);
  if (files === 0) failures.push(`[${rule.id}] read no file: its folders moved.`);
  for (const [path, stillFails] of pending) {
    if (!stillFails) failures.push(`[${rule.id}] ${path} is corrected: take it off \`pending\`.`);
  }
  summary.push(`  ${rule.id}: ${files} files${pending.size ? `, ${pending.size} pending (${[...new Set(Object.values(rule.pending))].join('; ')})` : ''}`);
}

if (only && summary.length === 0) {
  console.error(`Single source: there is no rule «${only}».`);
  process.exit(1);
}
if (failures.length) {
  console.error(`Single source: ${failures.length} place(s) answer on their own what already has an owner.\n`);
  for (const failure of [...new Set(failures)]) console.error(`  ${failure}`);
  process.exit(1);
}
console.log(`Single source: each question is answered in one place.\n${summary.join('\n')}`);
