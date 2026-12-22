// El informe de `--report`: el número de cada contexto y de cada carpeta, y el detalle de cada regla.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reportLines } from './report.mjs';

const CONTEXT = { a: 'alpha', b: 'beta', b2: 'beta' };
/** Un ciclo, con cada tramo como `[origen, destino, imports]`. */
const cycle = (rule, name, ...edges) => ({
  rule,
  from: edges[0][0],
  to: edges.slice(1).map(([from]) => from).join(' → '),
  fromFolder: null,
  toFolder: null,
  file: '(grafo)',
  line: 0,
  spec: name,
  edges: edges.map(([from, to, imports]) => ({ from, to, imports, file: `${from}/x.ts`, line: 7 })),
});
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
    ['salen', 'entran', 'ciclos'],
    ['alpha', '2', '1', '0'],
    ['a', '2', '1', '0'],
    ['beta', '1', '2', '0'],
    ['b', '0', '2', '0'],
    ['b2', '1', '0', '0'],
  ]);
});

test('un ciclo suma en cada carpeta y en cada contexto por los que pasa, una vez en cada uno', () => {
  const lines = reportLines(
    [
      cycle('folder-cycle', 'b <-> b2', ['b', 'b2', 3], ['b2', 'b', 1]),
      cycle('folder-cycle', 'a <-> b', ['a', 'b', 1], ['b', 'a', 1]),
      // Entre contextos no es de ninguna carpeta, aunque una se llame como el contexto.
      cycle('module-cycle', 'alpha <-> b', ['alpha', 'b', 1], ['b', 'alpha', 1]),
    ],
    { ...CONTEXT, z: 'b' },
  );
  const table = lines.slice(lines.indexOf('═══ Por contexto y carpeta ═══') + 3, lines.indexOf('═══ folder-cycle (2) ═══') - 1);
  assert.deepEqual(table.map((line) => line.trim().split(/\s+/)), [
    ['alpha', '0', '0', '2'],
    ['a', '0', '0', '1'],
    ['beta', '0', '0', '2'],
    ['b', '0', '0', '2'],
    ['b2', '0', '0', '1'],
    ['b', '0', '0', '1'],
  ]);
});

test('el detalle agrupa cada regla por par de contextos y de carpetas, y dice cuántas no lista', () => {
  const many = Array.from({ length: 14 }, (_, i) => edge('private-import', 'a', 'b', i + 1));
  const text = reportLines([...many, edge('private-import', 'a', 'b2')], CONTEXT).join('\n');
  assert.match(text, /═══ private-import \(15\) ═══\n\n {2}alpha -> beta {2}\(15\)\n {4}a -> b {2}\(14\)\n {6}a\/x\.ts:1 {2}\.\.\/b\/s/);
  assert.match(text, /a\/x\.ts:12 {2}\.\.\/b\/s\n {6}… y 2 más\n {4}a -> b2 {2}\(1\)/);
});

test('una regla de carpetas se lista bajo sus contextos, y un ciclo entre contextos o un forwardRef, sin carpeta de destino', () => {
  const text = reportLines(
    [
      edge('folder-private-import', 'b', 'b2', 1, { from: 'b', to: 'b2' }),
      cycle('module-cycle', 'alpha <-> beta', ['alpha', 'beta', 4], ['beta', 'alpha', 1]),
      { rule: 'forward-ref', from: 'beta', to: 'AModule', fromFolder: 'b', toFolder: null, file: 'b/b.module.ts', line: 9, spec: 'AModule' },
    ],
    CONTEXT,
  ).join('\n');
  assert.match(text, /═══ folder-private-import \(1\) ═══\n\n {2}beta -> beta {2}\(1\)\n {4}b -> b2 {2}\(1\)/);
  assert.match(text, /═══ module-cycle \(1\) ═══\n\n {2}alpha <-> beta {2}\(1\)\n {6}alpha → beta: 4 imports/);
  assert.match(text, /═══ forward-ref \(1\) ═══\n\n {2}beta -> AModule {2}\(1\)\n {4}b {2}\(1\)\n {6}b\/b\.module\.ts:9 {2}AModule/);
});

test('una tabla que no se puede leer se lista bajo el contexto del que la nombra, y sin carpeta, por la raíz', () => {
  const unreadable = { from: 'a', to: '(tabla interpolada)', toFolder: null, spec: '${table} (lee)' };
  const root = { from: '(raíz)', to: 'b', fromFolder: null, file: 'main.ts', spec: 'invoices (lee)' };
  const text = reportLines([edge('foreign-table-sql', 'a', 'b', 3, unreadable), edge('foreign-table-sql', 'a', 'b', 4, root)], CONTEXT).join('\n');
  assert.match(text, /\n {2}\(raíz\) -> beta {2}\(1\)\n {4}b {2}\(1\)\n {6}main\.ts:4 {2}invoices \(lee\)/);
  assert.match(text, /\n {2}alpha -> \(tabla interpolada\) {2}\(1\)\n {4}a {2}\(1\)\n {6}a\/x\.ts:3 {2}\$\{table\} \(lee\)/);
});

test('de un ciclo se lista cada tramo, y los de un mismo contexto no se recortan', () => {
  const inside = Array.from({ length: 13 }, (_, i) => cycle('folder-cycle', `b <-> b${i}`, ['b', `b${i}`, 58], [`b${i}`, 'b', 1]));
  const folders = Object.fromEntries(inside.map((v) => [v.edges[1].from, 'beta']));
  const text = reportLines(inside, { ...CONTEXT, ...folders }).join('\n');
  assert.match(text, /═══ folder-cycle \(13\) ═══\n\n {2}beta {2}\(13\)\n/);
  assert.match(text, / {4}b <-> b7 {2}\(1\)\n {6}b → b7: 58 imports, el primero en b\/x\.ts:7\n {6}b7 → b: un import, en b7\/x\.ts:7/);
  assert.equal(text.match(/un import, en/g).length, 13);
  assert.doesNotMatch(text, /… y/);
});
