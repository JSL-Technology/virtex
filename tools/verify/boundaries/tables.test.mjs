// Qué tablas declara y cuáles nombra cada archivo: por el texto de una consulta, por un constructor o un repositorio
// que se pide por nombre, y por una función que arma el SQL.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { entity, exampleModel, factsOf } from './test-support.mjs';

/** Lo que nombra `a/x.ts`, como `línea tabla (acción)`; una expresión, si no se puede leer. */
function namedBy(t, source, { files = {}, model } = {}) {
  const facts = factsOf(t, { 'b/invoice.entity.ts': entity('Invoice', 'invoices'), ...files, 'a/x.ts': source }, model);
  assert.deepEqual(facts.unreadable, []);
  return facts.tableNames.filter(({ file }) => file === 'a/x.ts').map(({ line, table, expression, action }) => `${line} ${table?.replace('public.', '') ?? expression} (${action})`);
}
const HEAD = "import { EntityManager } from 'typeorm';\n";

test('declara una tabla quien la nombra en @Entity, @ViewEntity o @JoinTable, con su esquema', (t) => {
  const facts = factsOf(t, {
    'a/e.ts': [
      "const NAME = 'by_constant';",
      "@Entity('by_name') export class A { @ManyToMany(() => B) @JoinTable({ name: 'a_b' }) bs: B[]; }",
      "@Entity('with_options', { schema: 'control_plane' }) export class B {}",
      "@Entity({ name: 'by_object', schema: 'control_plane' }) export class C {}",
      "@ViewEntity({ name: 'a_view', expression: '' }) export class D {}",
      '@Entity(NAME) export class E {}',
      "@ChildEntity('kind') export class F extends A {}",
    ].join('\n'),
  });
  assert.deepEqual(facts.unreadable, []);
  assert.deepEqual(facts.tables.map(({ line, className, table }) => `${line} ${className} ${table}`), [
    '2 A public.by_name',
    '2 null public.a_b',
    '3 B control_plane.with_options',
    '4 C control_plane.by_object',
    '5 D public.a_view',
    '6 E public.by_constant',
  ]);
});

test('una entidad que no escribe el nombre de su tabla no se puede leer', (t) => {
  const facts = factsOf(t, {
    'a/e.ts': "@Entity() export class A {}\n@Entity({ schema: 'x' }) export class B {}\n@Entity(nameOf('c')) export class C {}\nclass D { @JoinTable() es: E[]; }",
    'a/e.spec.ts': '@Entity() class Fake {}',
  });
  assert.deepEqual(facts.unreadable.map(({ file, line, message }) => `${file}:${line} ${message.split(':')[0]}`), [
    'a/e.ts:1 @Entity sin el nombre de su tabla',
    'a/e.ts:2 @Entity sin el nombre de su tabla',
    'a/e.ts:3 @Entity sin el nombre de su tabla',
    'a/e.ts:4 @JoinTable sin el nombre de su tabla',
  ]);
});

test('una consulta nombra cada tabla una vez, y si la escribe en una parte, la escribe', (t) => {
  const source = "const LATE = 'JOIN payments p ON true';\nconst q = `UPDATE invoices SET x = 1\n WHERE id IN (SELECT id FROM invoices JOIN customers c ON true) ${LATE}`;";
  assert.deepEqual(namedBy(t, source), ['1 payments (lee)', '2 invoices (escribe)', '3 customers (lee)']);
});

test('por nombre, en un constructor de consultas o al pedir un repositorio: el de la entidad es el de su tabla', (t) => {
  const source = `${HEAD}export function run(manager: EntityManager, source: DataSource) {
    source.getRepository('Invoice');
    manager.createQueryBuilder().select().from('invoices', 'i').innerJoin('payments', 'p', 'true');
    manager.createQueryBuilder('Invoice', 'i').leftJoinAndMapOne('i.payment', 'payments', 'p');
    manager.createQueryBuilder().delete().from('invoices');
    manager.createQueryBuilder().insert().into('invoices').values({});
    const builder = manager.createQueryBuilder();
    builder.update('invoices').set({});
  }`;
  assert.deepEqual(namedBy(t, source), [
    '3 invoices (pide su repositorio)',
    '4 payments (lee)',
    '4 invoices (lee)',
    '5 payments (lee)',
    '5 invoices (lee)',
    '6 invoices (escribe)',
    '7 invoices (escribe)',
    '9 invoices (escribe)',
  ]);
});

test('por nombre, a un gestor o a un QueryRunner', (t) => {
  const source = `${HEAD}export async function run(manager: EntityManager) {
    await manager.exists('Invoice', {});
    await manager.save(manager.create('Invoice', {}));
    const queryRunner = manager.connection.createQueryRunner();
    await queryRunner.clearTable('invoices');
  }`;
  assert.deepEqual(namedBy(t, source), ['3 invoices (lee)', '4 invoices (escribe)', '6 invoices (escribe)']);
});

test('no es una tabla: un alias, una entidad importada, el argumento de un repositorio ni lo que no es una consulta', (t) => {
  const source = `import { EntityManager, Repository } from 'typeorm';
  import { Invoice } from '../b/invoice.entity';
  export function run(manager: EntityManager, invoices: Repository<Invoice>, id: string) {
    invoices.createQueryBuilder('invoices');
    invoices.createQueryBuilder('invoices', manager.queryRunner);
    manager.getRepository(Invoice).delete(id);
    manager.find(Invoice, {});
    Buffer.from('invoices');
    Array.from(id);
    this.audit.update('invoices');
  }`;
  assert.deepEqual(namedBy(t, source).filter((name) => !name.includes('public')), []);
});

test('un nombre que el archivo no dice cuenta como ilegible, con la expresión que lo escribe', (t) => {
  const source = `import { TABLE } from './tables';
  ${HEAD}export function run(manager: EntityManager, name: string, wide: boolean) {
    manager.query(\`SELECT 1 FROM \${quoted(name)}\`);
    manager.query(\`SELECT 1 FROM \${wide ? 'invoices' : 'payments'}\`);
    manager.getRepository(name);
    manager.getRepository(TABLE);
    manager.query('SELECT 1 FROM ' );
  }`;
  assert.deepEqual(namedBy(t, source), [
    '4 ${quoted(name)} (lee)',
    '5 invoices (lee)',
    '5 payments (lee)',
    '8 … (lee)',
    '6 ${name} (pide su repositorio)',
    '7 ${TABLE} (pide su repositorio)',
  ]);
});

// ── Las funciones que reciben el nombre ───────────────────────────────────────────────────────────

const RECEIVERS = [
  { module: 'p/ownership', function: 'assertOwns', argument: 1 },
  { module: 'p/ownership', function: 'discover', argument: 0 },
  { module: 'p/ownership', property: 'table' },
];
const OWNERSHIP = [
  'export interface Dependent { table: string }',
  'export const discover = (name: string) => query(`SELECT 1 FROM "${name}"`);',
  'export function assertOwns(manager: unknown, table: string, dependents: Dependent[]) {',
  '  discover(table);',
  '  for (const dependent of dependents) query(`SELECT 1 FROM "${dependent.table}"`);',
  '  return query(`SELECT 1 FROM "${table}" WHERE id = $1`);',
  '}',
].join('\n');
const withReceivers = { files: { 'p/ownership.ts': OWNERSHIP, 'p/index.ts': "export * from './ownership';" }, model: exampleModel({ tableNameReceivers: RECEIVERS }) };

test('cuenta la llamada a una función que recibe el nombre, se importe como se importe', (t) => {
  const source = `import { assertOwns } from '../p/ownership';
  import { assertOwns as owns, discover } from '../p';
  import * as ownership from '../p/ownership';
  assertOwns(m, 'invoices', []);
  owns(m, 'payments', []);
  ownership.assertOwns(m, 'invoices', []);
  discover(wide ? 'invoices' : 'payments');`;
  assert.deepEqual(namedBy(t, source, withReceivers), ['4 invoices (lee)', '5 payments (lee)', '6 invoices (lee)', '7 invoices (lee)', '7 payments (lee)']);
});

test('cuenta la propiedad que lleva el nombre, y un nombre que el archivo no dice', (t) => {
  const source = `import { assertOwns, type Dependent } from '../p/ownership';
  const table = 'payments';
  const dependents: Dependent[] = [{ table: 'invoices' }, { table }, { table: names[0] }];
  assertOwns(m, nameOf(x), dependents);`;
  assert.deepEqual(namedBy(t, source, withReceivers), ['3 invoices (lee)', '3 payments (lee)', '3 ${names[0]} (lee)', '4 ${nameOf(x)} (lee)']);
});

test('no cuenta una clase, una función con el mismo nombre de otro sitio ni la propiedad de quien no lo importa', (t) => {
  const source = `import { assertOwns } from '../p/ownership';
  import { Invoice } from '../b/invoice.entity';
  assertOwns(m, Invoice, []);
  function run(assertOwns: Fn) { assertOwns(m, 'invoices'); }`;
  assert.deepEqual(namedBy(t, source, withReceivers), []);
  assert.deepEqual(namedBy(t, "import { assertOwns } from './mine'; assertOwns(m, 'invoices'); const x = { table: 'invoices' };", withReceivers), []);
  assert.deepEqual(namedBy(t, "import { discover } from '../p/ownership'; const x = { [table]: 'invoices' };", withReceivers), []);
});

test('dentro de la función no cuenta el nombre que le dan, y sí cualquier otro', (t) => {
  const own = `${OWNERSHIP}\nexport const other = (name: string) => query(\`SELECT 1 FROM \${name}\`);\ndiscover('invoices');`;
  const facts = factsOf(t, { 'b/invoice.entity.ts': entity('Invoice', 'invoices'), 'p/ownership.ts': own }, withReceivers.model);
  assert.deepEqual(facts.tableNames.map(({ line, table, expression }) => `${line} ${table ?? expression}`), ['8 ${name}', '9 public.invoices']);
});

test('una función declarada que ya no existe, o que ya no recibe ese argumento, no deja medir', (t) => {
  const moved = [...RECEIVERS, { module: 'p/gone', function: 'assertOwns', argument: 1 }, { module: 'p/ownership', function: 'discover', argument: 1 }];
  const facts = factsOf(t, { 'p/ownership.ts': OWNERSHIP }, exampleModel({ tableNameReceivers: [...moved, { module: 'p/ownership', property: 'view' }] }));
  assert.deepEqual(facts.unreadable.map(({ file, message }) => `${file} ${message.match(/#(\w+)/)[1]}`), ['p/gone.ts assertOwns', 'p/ownership.ts discover', 'p/ownership.ts view']);
});

test('un nombre de entidad que declaran dos carpetas no dice qué tabla es', (t) => {
  const facts = factsOf(t, {
    'b/product.entity.ts': entity('Product', 'products'),
    'c/product.entity.ts': entity('Product', 'products', 'control_plane'),
    'a/x.ts': "import { source } from './source';\nsource.getRepository('Product');\nsource.getRepository('products');",
  });
  assert.deepEqual(facts.unreadable.map(({ file, line, message }) => `${file}:${line} ${message}`), [
    'a/x.ts:2 Product es la entidad de public.products y de control_plane.products: nombra la tabla',
  ]);
});
