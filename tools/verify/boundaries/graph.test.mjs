// Los ciclos de un grafo: cada uno una vez, a cualquier distancia, y en el mismo orden siempre.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closingCyclesOf, graphOfTable, longCyclesOf, pairsOf } from './graph.mjs';

const pairs = (table) => pairsOf(graphOfTable(table)).map((pair) => pair.join(' '));
const long = (table) => longCyclesOf(graphOfTable(table)).map((path) => path.join(' '));
const closing = (table) => closingCyclesOf(graphOfTable(table)).map((path) => path.join(' '));

test('un par A ↔ B sale una vez, con el menor delante, y un ciclo más largo no es un par', () => {
  assert.deepEqual(pairs({ z: ['a', 'm'], a: ['z'], m: ['z', 'a'] }), ['a z', 'm z']);
  assert.deepEqual(pairs({ a: ['b'], b: ['c'], c: ['a'] }), []);
  assert.deepEqual(pairs({ a: ['a', 'b'], b: [] }), [], 'depender de uno mismo no es un par');
});

test('un ciclo largo sale una vez, desde su nodo menor y en el sentido de las aristas', () => {
  assert.deepEqual(long({ c: ['a'], a: ['b'], b: ['c'] }), ['a b c']);
  // Los dos sentidos son dos ciclos: se rompen quitando aristas distintas.
  assert.deepEqual(long({ a: ['b', 'c'], b: ['a', 'c'], c: ['a', 'b'] }), ['a b c', 'a c b']);
});

test('un par no es un ciclo largo, y un rombo o una cadena no son ningún ciclo', () => {
  assert.deepEqual(long({ a: ['b'], b: ['a'] }), []);
  assert.deepEqual(long({ a: ['b', 'c'], b: ['d'], c: ['d'], d: [] }), []);
  assert.deepEqual(long({ a: ['b'], b: ['c'], c: ['d'] }), []);
});

test('encuentra los ciclos de cualquier longitud, también los que comparten aristas', () => {
  assert.deepEqual(long({ a: ['b'], b: ['c'], c: ['d', 'a'], d: ['e'], e: ['a', 'c'] }), ['a b c', 'a b c d e', 'c d e']);
});

test('quitar una arista nunca crea un ciclo, y romper un par deja a la vista el que lo rodea', () => {
  const before = { a: ['b'], b: ['a', 'c'], c: ['a'] };
  const after = { a: ['b'], b: ['c'], c: ['a'] };
  assert.deepEqual([pairs(before), long(before)], [['a b'], ['a b c']]);
  assert.deepEqual([pairs(after), long(after)], [[], ['a b c']], 'el ciclo largo ya se contaba antes de romper el par');
});

test('cuenta exactamente los ciclos de un grafo completo', () => {
  const nodes = ['a', 'b', 'c', 'd', 'e', 'f'];
  const complete = Object.fromEntries(nodes.map((n) => [n, nodes.filter((x) => x !== n)]));
  // Σ C(6,k)·(k−1)! para k = 3…6: 40 + 90 + 144 + 120.
  assert.equal(long(complete).length, 394);
  assert.equal(new Set(long(complete)).size, 394);
  assert.equal(pairs(complete).length, 15);
});

test('no recorre los caminos que no pueden volver', () => {
  // Treinta rombos encadenados: 2^30 caminos y un solo ciclo, el que cierra la vuelta corta del principio.
  const table = { z0: ['a', 'x0', 'y0'], a: ['b'], b: ['z0'] };
  for (let i = 0; i < 30; i += 1) {
    table[`x${i}`] = [`z${i + 1}`];
    table[`y${i}`] = [`z${i + 1}`];
    table[`z${i + 1}`] = i === 29 ? [] : [`x${i + 1}`, `y${i + 1}`];
  }
  assert.deepEqual(long(table), ['a b z0']);
});

test('un grafo que no debe tener ciclos dice cuál tiene, uno por arista que lo cierra', () => {
  assert.deepEqual(closing({ a: ['a'] }), ['a a']);
  assert.deepEqual(closing({ a: ['b'], b: ['c'], c: ['b'], d: ['e'], e: ['d'] }), ['b c b', 'd e d']);
  assert.deepEqual(closing({ a: ['b', 'c'], b: ['d'], c: ['d'], d: [] }), []);
});
