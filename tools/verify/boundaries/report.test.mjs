// El informe de `--report`: el número de cada contexto y de cada carpeta, y el detalle de cada regla.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reportLines } from './report.mjs';

const CONTEXT = { a: 'alpha', b: 'beta', b2: 'beta' };
const edge = (rule, fromFolder, toFolder, line = 1, more = {}) => ({
  rule,
  from: CONTEXT[fromFolder],
  to: CONTEXT[toFolder],
  fromFolder,
  toFolder,
  file: `${fromFolder}/x.ts`,
  line,
  spec: `../${toFolder}/s`,
  ...more,
});

test('cuenta lo que sale y lo que entra en cada contexto y en cada carpeta, de mayor a menor', () => {
  const lines = reportLines([edge('private-import', 'a', 'b'), edge('private-import', 'a', 'b', 2), edge('private-import', 'b2', 'a')], CONTEXT);
  const table = lines.slice(lines.indexOf('═══ Por contexto y carpeta ═══') + 2, lines.indexOf('═══ private-import (3) ═══') - 1);
  assert.deepEqual(table.map((line) => line.trim().split(/\s+/)), [
    ['salen', 'entran'],
    ['alpha', '2', '1'],
    ['a', '2', '1'],
    ['beta', '1', '2'],
    ['b', '0', '2'],
    ['b2', '1', '0'],
  ]);
});

test('el detalle agrupa cada regla por par de contextos y de carpetas, y dice cuántas no lista', () => {
  const many = Array.from({ length: 14 }, (_, i) => edge('private-import', 'a', 'b', i + 1));
  const text = reportLines([...many, edge('private-import', 'a', 'b2')], CONTEXT).join('\n');
  assert.match(text, /═══ private-import \(15\) ═══\n\n {2}alpha -> beta {2}\(15\)\n {4}a -> b {2}\(14\)\n {6}a\/x\.ts:1 {2}\.\.\/b\/s/);
  assert.match(text, /a\/x\.ts:12 {2}\.\.\/b\/s\n {6}… y 2 más\n {4}a -> b2 {2}\(1\)/);
});

test('una regla de carpetas se lista bajo sus contextos, y un ciclo o un forwardRef, sin carpeta de destino', () => {
  const text = reportLines(
    [
      edge('folder-private-import', 'b', 'b2', 1, { from: 'b', to: 'b2' }),
      { rule: 'module-cycle', from: 'alpha', to: 'beta', fromFolder: null, toFolder: null, file: '(grafo)', line: 0, spec: 'alpha <-> beta' },
      { rule: 'forward-ref', from: 'beta', to: 'AModule', fromFolder: 'b', toFolder: null, file: 'b/b.module.ts', line: 9, spec: 'AModule' },
    ],
    CONTEXT,
  ).join('\n');
  assert.match(text, /═══ folder-private-import \(1\) ═══\n\n {2}beta -> beta {2}\(1\)\n {4}b -> b2 {2}\(1\)/);
  assert.match(text, /═══ module-cycle \(1\) ═══\n\n {2}alpha -> beta {2}\(1\)\n {6}\(grafo\):0 {2}alpha <-> beta/);
  assert.match(text, /═══ forward-ref \(1\) ═══\n\n {2}beta -> AModule {2}\(1\)\n {4}b {2}\(1\)\n {6}b\/b\.module\.ts:9 {2}AModule/);
  // Un ciclo no es de ninguna carpeta: no suma en la tabla.
  assert.doesNotMatch(text, /^ {2}alpha +\d/m);
});
