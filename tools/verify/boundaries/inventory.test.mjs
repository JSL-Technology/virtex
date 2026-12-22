// El documento del inventario: qué lleva cada sección, y que no recorta nada.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inventoryLines } from './inventory.mjs';
import { entity, exampleModel, measurementOf } from './test-support.mjs';

const imports = (...paths) => paths.map((path) => `import '${path}';\n`).join('');
const documentOf = (t, files, model) => inventoryLines(measurementOf(t, files, model), 'commit `abc`').join('\n');
/** Una sección, sin su título. */
const section = (text, letter) => text.split(/^## /m).find((part) => part.startsWith(`${letter}. `)).split('\n').slice(1).join('\n').trim();

test('dice qué código mide y cuántas violaciones tiene cada regla', (t) => {
  const text = documentOf(t, { 'a/a.ts': '', 'b/b.ts': imports('../a/a', '../a/x') });
  assert.match(text, /^# Inventario de acoplamiento del backend\n\n\*\*Código medido:\*\* commit `abc`\n/);
  assert.match(text, /\| `forbidden-dependency` \| 2 \|\n\| `private-import` \| 2 \|\n\| \*\*Total\*\* \| \*\*4\*\* \|/);
});

test('la ficha es una fila por carpeta, con una raya donde no hay nada', (t) => {
  const rows = section(documentOf(t, { 'a/a.ts': '', 'b/b.ts': imports('../a/a') }), 'A').split('\n').slice(-2);
  assert.deepEqual(rows, ['| `a` | alpha | 1 | 0 | 0 | 1 | 0 | 2 | — | — | — |', '| `b` | beta | 1 | 1 | 1 | 0 | 2 | 0 | — | `a` 1 | — |']);
});

test('los ciclos van por tráfico, y de los largos se dice el tramo con menos imports', (t) => {
  const model = exampleModel({ groupOfFolder: { b: 'beta', b2: 'beta', b3: 'beta', c: 'gamma' } });
  const text = section(
    documentOf(
      t,
      {
        'b/b.ts': imports('../b2/x', '../b2/y'),
        'b2/b2.ts': imports('../b3/x', '../c/x', '../c/y'),
        'b3/b3.ts': imports('../b/x', '../b/y', '../b2/x'),
        'c/c.ts': imports('../b2/x'),
      },
      model,
    ),
    'B',
  );
  assert.match(text, /^### De dos carpetas \(2\)$/m);
  assert.match(text, /\| `b2` \| `c` \| 2 \| 1 \| beta \| gamma \|\n\| `b2` \| `b3` \| 1 \| 1 \| beta \| beta \|/);
  assert.match(text, /^### De tres o más, dentro de un contexto \(1\)$/m);
  assert.match(text, /\| b → b2 → b3 → b \| beta \| b2 → b3 \(1\) \|/);
});

test('los pares de contextos suman cada regla, sin lo que no tiene carpeta de destino', (t) => {
  const model = exampleModel({ tableNameReceivers: [] });
  const text = section(
    documentOf(
      t,
      {
        'a/a.ts': imports('../b/b.service', '../b/b.service'),
        'b/b.service.ts': imports('../a/contracts'),
        'b/b.module.ts': 'forwardRef(() => AModule);',
        'b2/b2.ts': "db.query('SELECT 1 FROM ' + table);",
      },
      model,
    ),
    'C',
  );
  assert.deepEqual(text.split('\n').slice(-2), ['| alpha → beta | 2 | `private-import` 2 |', '| beta → alpha | 1 | `forbidden-dependency` 1 |']);
});

test('el listado no recorta: están todas las violaciones, y de un ciclo, cada tramo', (t) => {
  const many = Array.from({ length: 40 }, (_, i) => `../b/x${i}.service`);
  const text = section(documentOf(t, { 'a/a.ts': imports(...many), 'b/b.ts': imports('../a/contracts') }), 'D');
  assert.match(text, /^### private-import \(40\)\n\n\*\*alpha → beta\*\* \(40\)\n\n```text\na → b {2}\(40\)\n {2}a\/a\.ts:1 {2}\.\.\/b\/x0\.service\n/m);
  assert.equal(text.match(/^ {2}a\/a\.ts:\d+ {2}\.\.\/b\//gm).length, 40);
  assert.match(text, /a ↔ b {2}\(1\)\n {2}a → b: 40 imports, el primero en a\/a\.ts:1\n {2}b → a: un import, en b\/b\.ts:1/);
});

test('las relaciones por nombre salen si van a otra carpeta, también la que ninguna entidad declara', (t) => {
  const text = documentOf(t, {
    'a/line.entity.ts': [
      "import { Entity, ManyToOne } from 'typeorm';",
      "@Entity('lines')",
      'export class Line {',
      "  @ManyToOne('Invoice') invoice: unknown;",
      "  @ManyToOne('Line') parent: unknown;",
      "  @ManyToOne('Gone') gone: unknown;",
      '}',
    ].join('\n'),
    'b/invoice.entity.ts': entity('Invoice', 'invoices'),
  });
  assert.match(text, /^## E\. Relaciones declaradas por el nombre de la entidad \(2\)$/m);
  assert.match(section(text, 'E'), /\*\*alpha → \(ninguna entidad\)\*\* \(1\)\n\n```text\na {2}\(1\)\n {2}a\/line\.entity\.ts:6 {2}Gone\n```/);
  assert.match(section(text, 'E'), /\*\*alpha → beta\*\* \(1\)\n\n```text\na → b {2}\(1\)\n {2}a\/line\.entity\.ts:4 {2}Invoice\n```/);
});
