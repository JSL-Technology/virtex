import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { valuesIn } from './lib/declared-values.mjs';

const read = (source) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'declared-')), 'source.ts');
  fs.writeFileSync(file, source);
  return valuesIn(file);
};

test('the values of an enum, a union, a list and the names of a table', () => {
  const found = read(`
    export enum Status { DRAFT = 'DRAFT', SENT = 'SENT' }
    export type Reason = 'late' | 'lost' | Other | null;
    type Other = 'broken';
    export const KINDS = ['a', 'b'] as const;
    export type Kind = (typeof KINDS)[number];
    const TONES = { ok: 'success', 'not-ok': 'danger' } satisfies Record<string, string>;
    type Tone = keyof typeof TONES;
    export type StatusValue = \`\${Status}\`;
    export const MORE = [...KINDS, 'c'] as const;`);
  assert.deepEqual(found.get('Status'), ['DRAFT', 'SENT']);
  assert.deepEqual(found.get('Reason'), ['late', 'lost', 'broken']);
  assert.deepEqual(found.get('Kind'), ['a', 'b']);
  assert.deepEqual(found.get('Tone'), ['ok', 'not-ok']);
  assert.deepEqual(found.get('TONES.*'), ['success', 'danger']);
  assert.deepEqual(found.get('StatusValue'), ['DRAFT', 'SENT']);
  assert.deepEqual(found.get('MORE'), ['a', 'b', 'c']);
});

test('the field of an interface or a class', () => {
  const found = read(`
    interface Run { trigger: 'manual' | 'event'; at: string }
    class Page { readonly kinds = ['forecast', 'anomaly'] as const; }`);
  assert.deepEqual(found.get('Run.trigger'), ['manual', 'event']);
  assert.deepEqual(found.get('Page.kinds'), ['forecast', 'anomaly']);
});

test('what cannot be listed is not half listed: an open type, a type of another file, a type that names itself', () => {
  const found = read(`
    import { Elsewhere } from './elsewhere';
    type Open = 'a' | string;
    type Partly = 'a' | Elsewhere;
    type Loop = 'a' | Loop;
    const SPREAD = { ...Elsewhere, b: 1 };
    const LONGER = [...Elsewhere, 'b'];
    type Dated = \`\${Elsewhere}-day\`;`);
  for (const name of ['Open', 'Partly', 'Loop', 'SPREAD', 'LONGER', 'Dated']) assert.equal(found.has(name), false, name);
});
