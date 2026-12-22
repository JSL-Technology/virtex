// Qué argumento entrega la transacción del llamador (ADR-0044 §3): por su declaración, no por su nombre.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { parseSources } from './syntax.mjs';
import { handedOver } from './transactions.mjs';

const TYPES = "import { DataSource, EntityManager, QueryRunner, Repository } from 'typeorm';\n";

/** Lo que entrega el primer argumento de la llamada a `give` de un código de ejemplo. */
function given(code) {
  const { files, unreadable } = parseSources(new Map([['x.ts', TYPES + code]]));
  assert.deepEqual(unreadable, [], code);
  let argument = null;
  const visit = (node) => {
    if (ts.isCallExpression(node) && node.expression.getText() === 'give') [argument] = node.arguments;
    ts.forEachChild(node, visit);
  };
  visit(files.get('x.ts'));
  assert.ok(argument, `sin llamada a give: ${code}`);
  return handedOver(argument);
}

const HANDS_OVER = [
  ['un parámetro con su tipo, se llame como se llame', 'const f = (m: EntityManager) => give(m);', 'm'],
  ['un parámetro opcional o que admite null', 'function f(session?: EntityManager | null) { give(session); }', 'session'],
  ['un tipo recortado', "const f = (run: Pick<EntityManager, 'query'>) => give(run);", 'run'],
  ['un tipo importado en línea', "const f = (db: import('typeorm').EntityManager) => give(db);", 'db'],
  ['lo que recibe la función de una transacción', 'class S { run() { return this.dataSource.transaction(async (t) => give(t)); } }', 't'],
  ['el manager de un QueryRunner', 'const f = (runner: QueryRunner) => give(runner.manager);', 'runner'],
  ['un QueryRunner recién creado', 'class S { run() { const qr = this.dataSource.createQueryRunner(); give(qr); } }', 'qr'],
  ['una variable que guarda la transacción', 'const f = (m: EntityManager) => { const own = m; give(own); };', 'own'],
  ['el manager de un contexto', 'const f = (context: PostingContext) => give(context.manager);', 'manager'],
  ['un manager desestructurado de un contexto', 'const f = (context: PostingContext) => { const { manager } = context; give(manager); };', 'manager'],
  ['un parámetro desestructurado con su tipo', 'const f = ({ db }: { db: EntityManager }) => give(db);', 'db'],
  ['un nombre reservado sin tipo, que otra función le pasa', 'class S { run() { return this.locked(1, async (manager) => give(manager)); } }', 'manager'],
  ['la transacción, o el gestor global si no la hay', 'class S { run(em?: EntityManager) { give(em ?? this.dataSource.manager); } }', 'em'],
  ['un repositorio atado a la transacción', 'const f = (m: EntityManager) => give(m.getRepository(Invoice));', 'm'],
  ['un objeto que la lleva', 'const f = (m: EntityManager) => give({ id: 1, tx: m });', 'm'],
  ['un objeto que la lleva con su nombre', 'const f = (manager: EntityManager) => give({ id: 1, manager });', 'manager'],
  ['una lista que la lleva', 'const f = (m: EntityManager) => give([1, m]);', 'm'],
  ['un cambio de tipo no cambia el valor', 'const f = (m: EntityManager) => give((m as unknown as Custom)!);', 'm'],
];

const KEEPS = [
  ['el gestor global', 'class S { run() { give(this.dataSource.manager); } }'],
  ['el gestor de un repositorio inyectado', 'class S { run() { give(this.invoices.manager); } }'],
  ['el gestor global, a través de una variable', 'class S { run() { const manager = this.dataSource.manager; give(manager); } }'],
  ['el gestor global, desestructurado', 'class S { run() { const { manager } = this.dataSource; give(manager); } }'],
  ['el gestor de una fuente de datos que llega por parámetro', 'const f = (source: DataSource) => give(source.manager);'],
  ['el gestor de un repositorio que llega por parámetro', 'const f = (repository: Repository<Invoice>) => give(repository.manager);'],
  ['un repositorio del gestor global', 'class S { run() { give(this.dataSource.manager.getRepository(Invoice)); } }'],
  ['lo que calcula otra llamada con ella', 'const f = async (m: EntityManager) => give(await today(m));'],
  ['lo que devuelve una consulta suya', 'const f = async (manager: EntityManager) => give(await manager.findOneBy(Invoice, { id }));'],
  ['una función que la usa', 'const f = (manager: EntityManager) => give(() => manager.query(sql));'],
  ['un método de un objeto que la usa', 'const f = (manager: EntityManager) => give({ run() { return manager.query(sql); } });'],
  ['otro dato, aunque la transacción esté a la vista', 'const f = (manager: EntityManager, id: string) => give(id);'],
  ['un nombre reservado que el archivo declara con otro tipo', "import { Manager } from './staff';\nconst f = (person: Manager) => give(person);"],
  ['una transacción tapada por una variable con el mismo nombre', 'class S { run(manager: EntityManager) { { const manager = this.dataSource.manager; give(manager); } } }'],
];

for (const [what, code, name] of HANDS_OVER) test(`entrega la transacción: ${what}`, () => assert.equal(given(code), name));
for (const [what, code] of KEEPS) test(`no la entrega: ${what}`, () => assert.equal(given(code), null));
