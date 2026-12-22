// El lector (ADR-0044 §2 y §3): qué hechos saca de cada archivo, y qué se niega a leer a medias.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFacts } from './extract.mjs';
import { compile } from './model.mjs';
import { exampleModel } from './test-support.mjs';

/** Los hechos de unos archivos en memoria. Las carpetas son los primeros segmentos de sus rutas. */
function facts(files) {
  const folders = new Set(Object.keys(files).filter((path) => path.includes('/')).map((path) => path.split('/')[0]));
  return extractFacts(new Map(Object.entries(files)), folders, compile(exampleModel()));
}

// ── Imports ──────────────────────────────────────────────────────────────────────────────────────

test('cuenta como import todo lo que nombra otro archivo', () => {
  const { imports, unreadable } = facts({
    'a/x.ts': [
      "import { S } from '../b/s';",
      "import type { T } from '../b/t';",
      "import '../b/side-effect';",
      "export * from '../b/all';",
      "export { N } from '../b/named';",
      "import E = require('../b/equals');",
      "const lazy = () => import('../b/lazy');",
      "const old = require('../b/old');",
      "type I = import('../b/inline').I;",
      'const tpl = () => import(`../b/template`);',
    ].join('\n'),
  });
  assert.deepEqual(unreadable, []);
  assert.deepEqual(
    imports.map((i) => `${i.line} ${i.target}`),
    ['1 b/s', '2 b/t', '3 b/side-effect', '4 b/all', '5 b/named', '6 b/equals', '7 b/lazy', '8 b/old', '9 b/inline', '10 b/template'],
  );
});

test('no es un import un paquete, un comentario, un texto que lo cita ni jest.mock', () => {
  const { imports } = facts({
    'a/x.ts': [
      "import { Injectable } from '@nestjs/common';",
      "// import { S } from '../b/s';",
      "/* import { S } from '../b/s'; */",
      'const cited = "import { S } from \'../b/s\'";',
      "jest.mock('../b/s');",
      'const dynamic = (path: string) => import(path);',
    ].join('\n'),
  });
  assert.deepEqual(imports, []);
});

test('un import de varias líneas está en la de su ruta, y uno que sale de la aplicación no tiene destino', () => {
  const { imports } = facts({ 'a/x.ts': "import {\n  A,\n  B,\n} from '../b/s';\nimport { L } from '../../../libs/l';" });
  assert.deepEqual(imports, [
    { file: 'a/x.ts', line: 4, specifier: '../b/s', target: 'b/s' },
    { file: 'a/x.ts', line: 5, specifier: '../../../libs/l', target: null },
  ]);
});

test('un /* dentro de una cadena no esconde lo que sigue', () => {
  const { imports, entities } = facts({
    'a/x.ts': ["@Controller('files/*')", 'export class C {}', "import { S } from '../b/s';", "@Entity('t')", 'export class T {}', '/* fin */'].join('\n'),
  });
  assert.deepEqual(imports.map((i) => i.target), ['b/s']);
  assert.deepEqual(entities, [{ file: 'a/x.ts', className: 'T' }]);
});

test('producción no puede importar código de prueba, ni por el índice de la carpeta', () => {
  const { unreadable } = facts({
    'a/x.ts': "import { clock } from './testing/clock';\nimport { fake } from '../b/s.testing';",
    'a/y.ts': "import { all } from './testing';",
    'a/x.spec.ts': "import { clock } from './testing/clock';",
    'b/s.testing.ts': "import { clock } from '../a/testing/clock';",
  });
  assert.deepEqual(
    unreadable.map((u) => `${u.file}:${u.line} ${u.message}`),
    [
      'a/x.ts:1 producción importa a/testing/clock, que es código de prueba (TEST_FILES)',
      'a/x.ts:2 producción importa b/s.testing, que es código de prueba (TEST_FILES)',
      'a/y.ts:1 producción importa a/testing, que es código de prueba (TEST_FILES)',
    ],
  );
});

// ── Entidades y su registro ──────────────────────────────────────────────────────────────────────

test('ve una entidad con cualquier decorador delante, detrás o con paréntesis dentro', () => {
  const { entities } = facts({
    'a/e.ts': [
      "@Entity({ name: 'invoices' })",
      "@Index(['organizationId', 'number'], { unique: true, where: '(number IS NOT NULL)' })",
      '@Check(`(total >= 0) AND (paid <= total)`)',
      'export class Invoice {}',
      "@Check('(a > 0)')",
      '@Entity()',
      'export abstract class Base {}',
      "@ViewEntity({ expression: 'SELECT 1' })",
      'class View {}',
      '@ChildEntity()',
      'export class Child extends Base {}',
      '@Injectable()',
      'export class Service {}',
    ].join('\n'),
  });
  assert.deepEqual(entities.map((e) => e.className), ['Invoice', 'Base', 'View', 'Child']);
});

test('cada entidad de forFeature apunta al archivo que la declara', () => {
  const { registrations, unreadable } = facts({
    'b/bee.entity.ts': "@Entity('bees') export class Bee {}",
    'a/a.module.ts': [
      '@Module({',
      '  imports: [',
      '    TypeOrmModule.forFeature([',
      '      Bee, // de otro',
      '      Unknown,',
      '    ]),',
      "    BullModule.forFeature('cola'),",
      '  ],',
      '})',
      'export class AModule {}',
    ].join('\n'),
  });
  assert.deepEqual(unreadable, []);
  assert.deepEqual(registrations, [
    { file: 'a/a.module.ts', line: 3, className: 'Bee', entityFile: 'b/bee.entity.ts' },
    { file: 'a/a.module.ts', line: 3, className: 'Unknown', entityFile: null },
  ]);
});

test('si dos carpetas tienen una entidad con el mismo nombre, decide el import', () => {
  const twins = { 'b/line.ts': "@Entity('b_lines') export class Line {}", 'c/line.ts': "@Entity('c_lines') export class Line {}" };
  const module = (from) => `import { Line } from '${from}';\nTypeOrmModule.forFeature([Line]);`;
  const imported = facts({ ...twins, 'a/a.module.ts': module('../c/line'), 'b/b.module.ts': module('./line') });
  assert.deepEqual(imported.registrations.map((r) => r.entityFile), ['c/line.ts', 'b/line.ts']);
  assert.deepEqual(imported.unreadable, []);

  const ambiguous = facts({ ...twins, 'a/a.module.ts': module('../d/barrel'), 'd/barrel.ts': '' });
  assert.deepEqual(ambiguous.unreadable, [
    { file: 'a/a.module.ts', line: 2, message: 'Line está declarada en b/line.ts y c/line.ts: impórtala desde su archivo' },
  ]);
});

test('una relación por el nombre de la entidad apunta al archivo que la declara, y la que dice su clase no cuenta', () => {
  const invoice = 'b/invoice.entity.ts';
  const related = (relation, file = 'a/line.entity.ts') =>
    facts({ [invoice]: "@Entity('invoices') export class Invoice {}", [file]: `@Entity('lines')\nexport class Line {\n  ${relation}\n  x: unknown;\n}` }).relations;
  for (const relation of ["@ManyToOne('Invoice')", "@OneToMany('Invoice', 'lines')", "@typeorm.OneToOne('Invoice' as never, {})", '@ManyToMany(`Invoice`)']) {
    assert.deepEqual(related(relation), [{ file: 'a/line.entity.ts', line: 3, className: 'Invoice', entityFile: invoice }], relation);
  }
  // Ninguna entidad se llama así: una errata, o una que ya no existe.
  assert.deepEqual(related("@ManyToOne('Invoise')").map((r) => r.entityFile), [null]);
  for (const relation of ['@ManyToOne(() => Invoice)', "@Column('Invoice')", '@ManyToOne()', '@ManyToOne']) assert.deepEqual(related(relation), [], relation);
  assert.deepEqual(related("@ManyToOne('Invoice')", 'a/line.entity.spec.ts'), []);
});

test('si dos carpetas declaran la entidad que nombra una relación, no se sabe cuál es', () => {
  const twins = { 'b/line.ts': "@Entity('b_lines') export class Line {}", 'c/line.ts': "@Entity('c_lines') export class Line {}" };
  const { unreadable } = facts({ ...twins, 'a/note.ts': "@Entity('notes')\nexport class Note {\n  @ManyToOne('Line') line: unknown;\n}" });
  assert.deepEqual(unreadable, [{ file: 'a/note.ts', line: 3, message: 'Line está declarada en b/line.ts y c/line.ts: impórtala desde su archivo' }]);
});

// ── A quién se entrega la transacción ────────────────────────────────────────────────────────────

const HEAD = ["import { EntityManager } from 'typeorm';", "import { Ledger, closePeriod, Periods as P } from '../b/ledger';", "import * as books from '../b/books';", "import type { Port } from '../b/ports/port';"].join('\n');

/** A quién entrega la transacción una clase de ejemplo con este constructor y este cuerpo de `run`. */
function receivers(body, constructor = '', members = '') {
  const { handoffs, unreadable } = facts({
    'a/s.ts': `${HEAD}\nexport class S {\n${members}\nconstructor(${constructor}) {}\nasync run(m: EntityManager, id: string) {\n${body}\n}\n}`,
  });
  assert.deepEqual(unreadable, [], body);
  return handoffs.map((h) => `${h.receiver}(${h.argument}) → ${h.target}`);
}

test('la recibe un servicio inyectado, sea por constructor, por propiedad u opcional', () => {
  assert.deepEqual(receivers('return this.ledger.post(id, m);', 'private readonly ledger: Ledger'), ['ledger.post(m) → b/ledger']);
  assert.deepEqual(receivers('return this.ledger.post(id, m);', '@Optional() private readonly ledger?: Ledger'), ['ledger.post(m) → b/ledger']);
  assert.deepEqual(receivers('return this.ledger?.post(id, m);', '', '@Inject() private ledger: Ledger;'), ['ledger.post(m) → b/ledger']);
  assert.deepEqual(receivers('return this.ledger.post(id, m);', '', 'private ledger = new Ledger();'), ['ledger.post(m) → b/ledger']);
});

test('la recibe una función importada, un método estático, un espacio de nombres, una variable o una clase', () => {
  assert.deepEqual(receivers('return closePeriod(m, id);'), ['closePeriod(m) → b/ledger']);
  assert.deepEqual(receivers('return P.close(m);'), ['P.close(m) → b/ledger']);
  assert.deepEqual(receivers('return books.close(m);'), ['books.close(m) → b/books']);
  assert.deepEqual(receivers('const port: Port = this.registry.get(id); return port.post({ id, manager: m });'), ['port.post(m) → b/ports/port']);
  assert.deepEqual(receivers('return new Ledger(m);'), ['new Ledger(m) → b/ledger']);
});

test('de dos llamadas, una dentro de otra, cuenta la que recibe la transacción', () => {
  assert.deepEqual(receivers('return this.ledger.post(await closePeriod(m), id);', 'private ledger: Ledger'), ['closePeriod(m) → b/ledger']);
  assert.deepEqual(receivers('return this.ledger.post(await closePeriod(m), m);', 'private ledger: Ledger').sort(), [
    'closePeriod(m) → b/ledger',
    'ledger.post(m) → b/ledger',
  ]);
});

test('no la recibe otro contexto si la función o la clase son del propio archivo, o de un paquete', () => {
  assert.deepEqual(receivers('const closePeriod = (x: EntityManager) => x; return closePeriod(m);'), [], 'una local tapa a la importada');
  assert.deepEqual(receivers('return this.load(m);', '', 'private load(manager: EntityManager) {}'), []);
  assert.deepEqual(receivers('return this.other.post(m);', 'private other: SomethingLocal'), []);
  assert.deepEqual(receivers('return this.ledger.post(id);', 'private ledger: Ledger'), []);
});

test('cada clase del archivo resuelve sus propias propiedades', () => {
  const { handoffs } = facts({
    'a/s.ts': `${HEAD}
class First { constructor(private books: Ledger) {} run(m: EntityManager) { this.books.a(m); } }
class Second { constructor(private books: Port) {} run(m: EntityManager) { this.books.b(m); } }`,
  });
  assert.deepEqual(handoffs.map((h) => `${h.receiver} → ${h.target}`), ['books.a → b/ledger', 'books.b → b/ports/port']);
});

// ── forwardRef ───────────────────────────────────────────────────────────────────────────────────

test('un forwardRef cuenta en un módulo, por la clase a la que apunta', () => {
  const { forwardRefs } = facts({
    'a/a.module.ts': '@Module({ imports: [forwardRef(() => BModule), forwardRef(() => (books.CModule))] }) export class AModule {}',
    'a/s.ts': 'class S { constructor(@Inject(forwardRef(() => T)) private t: T) {} }',
  });
  assert.deepEqual(forwardRefs, [
    { file: 'a/a.module.ts', line: 1, target: 'BModule' },
    { file: 'a/a.module.ts', line: 1, target: 'CModule' },
  ]);
});

// ── Lo que no se puede leer ──────────────────────────────────────────────────────────────────────

test('lo que dejaría la medición corta es ilegible, con su archivo y su línea', () => {
  const at = (code) => facts({ 'a/a.module.ts': code }).unreadable.map((u) => `${u.line} ${u.message}`);
  assert.deepEqual(at('const all = [Bee];\nTypeOrmModule.forFeature(all);'), ['2 forFeature sin la lista de entidades escrita en la llamada']);
  assert.deepEqual(at('TypeOrmModule.forFeature([...all]);'), ['1 forFeature sin la lista de entidades escrita en la llamada']);
  assert.deepEqual(at('TypeOrmModule.forFeature();'), ['1 forFeature sin la lista de entidades escrita en la llamada']);
  assert.deepEqual(at('forwardRef(() => { return BModule; });'), ['1 forwardRef sin una clase: escribe forwardRef(() => Clase)']);
  const [broken] = at("import { S } from '../b/s';\nexport class A {");
  assert.match(broken, /^2 /);
});
