// La ficha de cada carpeta: tamaño, acoplamiento, violaciones y ciclos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIMIT } from '../file-size/measure.mjs';
import { cardsOf } from './cards.mjs';
import { exampleModel, measurementOf } from './test-support.mjs';

const imports = (...paths) => paths.map((path) => `import '${path}';\n`).join('');
const cardOf = (t, folder, files, model) => cardsOf(measurementOf(t, files, model)).find((card) => card.folder === folder);

test('pesa solo producción, sin las migraciones, y dice qué archivos pasan del límite', (t) => {
  const card = cardOf(t, 'a', {
    'a/a.service.ts': 'x;\n'.repeat(LIMIT + 1),
    'a/dto/a.dto.ts': 'x;\n'.repeat(LIMIT),
    'a/a.service.spec.ts': 'x;\n'.repeat(LIMIT + 1),
    'a/testing/fake.ts': 'x;\n',
    'a/migrations/1-Init.ts': 'x;\n'.repeat(LIMIT + 1),
    'b/b.ts': 'x;\n',
  });
  assert.equal(card.context, 'alpha');
  assert.equal(card.files, 2);
  assert.equal(card.lines, 2 * LIMIT + 1);
  assert.deepEqual(card.oversized, [{ file: 'a/a.service.ts', lines: LIMIT + 1 }]);
});

test('depende de las carpetas que importa, y de ella, las que la importan: una prueba y la raíz no cuentan', (t) => {
  const files = {
    'main.ts': imports('./b/b.service'),
    'a/a.service.ts': imports('../b/b.service', '../b/contracts', '../p/p', './other'),
    'a/other.ts': '',
    'a/a.service.spec.ts': imports('../c/c.service'),
    'b/b.service.ts': imports('../p/p'),
    'c/c.service.ts': '',
    'p/p.ts': '',
  };
  const coupling = ({ dependsOn, dependents }) => ({ dependsOn, dependents });
  assert.deepEqual(coupling(cardOf(t, 'a', files)), { dependsOn: ['b', 'p'], dependents: [] });
  assert.deepEqual(coupling(cardOf(t, 'b', files)), { dependsOn: ['p'], dependents: ['a'] });
  assert.deepEqual(coupling(cardOf(t, 'c', files)), { dependsOn: [], dependents: [] });
  assert.deepEqual(coupling(cardOf(t, 'p', files)), { dependsOn: [], dependents: ['a', 'b'] });
});

test('interno ajeno es lo que otra carpeta no publica, también en el mismo contexto', (t) => {
  const { internals } = cardOf(t, 'b', {
    'b/b.service.ts': imports('../b2/b2.service', '../b2/entities/x.entity', '../b2/contracts', '../a/a.service', '../p/p', './own'),
    'b/b.service.spec.ts': imports('../c/c.service'),
    'b2/b2.service.ts': '',
    'a/a.service.ts': '',
    'c/c.service.ts': '',
    'p/p.ts': '',
  });
  assert.deepEqual(internals, [['b2', 2], ['a', 1]]);
});

test('lleva sus violaciones, y separa los ciclos de dos de los más largos', (t) => {
  // b ↔ b2, y b → b2 → b3 → b.
  const files = {
    'a/a.ts': '',
    'b/b.ts': imports('../b2/b2', '../a/a'),
    'b2/b2.ts': imports('../b/b', '../b3/b3'),
    'b3/b3.ts': imports('../b/b'),
  };
  const model = exampleModel({ groupOfFolder: { a: 'alpha', b: 'beta', b2: 'beta', b3: 'beta' } });
  const summary = ({ counts, pairedWith, longCycles }) => ({ counts, pairedWith, longCycles });
  // b → a la prohíbe el grafo y entra en su interior: son dos violaciones.
  assert.deepEqual(summary(cardOf(t, 'b', files, model)), { counts: { out: 2, in: 0, cycles: 2 }, pairedWith: ['b2'], longCycles: 1 });
  assert.deepEqual(summary(cardOf(t, 'b3', files, model)), { counts: { out: 0, in: 0, cycles: 1 }, pairedWith: [], longCycles: 1 });
  assert.deepEqual(summary(cardOf(t, 'a', files, model)), { counts: { out: 0, in: 2, cycles: 0 }, pairedWith: [], longCycles: 0 });
});
