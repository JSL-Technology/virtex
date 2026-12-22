// Las reglas de frontera sobre árboles de ejemplo: cada regla dispara en su caso y calla en los
// vecinos, y el motivo de que no dispare es el que la correspondencia usará para explicar un cambio
// de modelo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EDGE_RULES, RULES, analyze, compile } from './rules.mjs';
import { exampleModel, factsOf, keysOf, violationsOf } from './test-support.mjs';

/** Un archivo de `a` por cada ruta, y las que quedan como interior de `b`. */
const interiorOf = (t, paths, importer) => {
  const imports = Object.fromEntries(paths.map((path, i) => [importer(i), `import { X } from '../${path}';`]));
  return violationsOf(t, { ...imports, 'b/index.ts': '' }).map((v) => v.spec.slice(3));
};

test('la superficie pública de una carpeta: su índice, su módulo, y contracts, ports y events', (t) => {
  const published = ['b', 'b/index', 'b/b.module', 'b/contracts', 'b/contracts/shape', 'b/ports/deep/port', 'b/events/fact'];
  assert.deepEqual(interiorOf(t, published, (i) => `a/x${i}.ts`), []);
});

test('todo lo demás es interior, aunque el nombre se parezca', (t) => {
  const interior = ['b/services/s', 'b/service', 'b/nested/n.module', 'b/nested/contracts/c', 'b/contracts-v2/c', 'b/nested/index'];
  assert.deepEqual(interiorOf(t, interior, (i) => `a/x${i}.ts`).sort(), [...interior].sort());
});

test('una arista que el DAG no permite es forbidden-dependency', (t) => {
  const found = violationsOf(t, { 'b/x.ts': "import { AModule } from '../a/a.module';", 'a/a.module.ts': '' });
  assert.deepEqual(keysOf(found), ['forbidden-dependency|beta|alpha']);
});

test('el interior de otro grupo es private-import, y con una arista prohibida cuenta las dos', (t) => {
  assert.deepEqual(keysOf(violationsOf(t, { 'a/x.ts': "import { S } from '../b/services/s';", 'b/services/s.ts': '' })), [
    'private-import|alpha|beta',
  ]);
  assert.deepEqual(keysOf(violationsOf(t, { 'b/x.ts': "import { E } from '../a/entities/e';", 'a/entities/e.ts': '' })), [
    'forbidden-dependency|beta|alpha',
    'private-import|beta|alpha',
  ]);
});

test('dentro de un grupo no se cuenta nada, y una pieza de construcción se importa por ruta', (t) => {
  const found = violationsOf(t, {
    'b/x.ts': "import { Z } from '../b2/internal/z';",
    'a/x.ts': "import { U } from '../p/utils/u';",
    'b2/internal/z.ts': '',
    'p/utils/u.ts': '',
  });
  assert.deepEqual(found, []);
});

test('lo que una pieza de construcción exceptúa es interior como el de cualquier carpeta', (t) => {
  const model = exampleModel({ buildingBlocks: { folders: ['p'], except: ['p/domain', 'p/clock'] } });
  const found = violationsOf(
    t,
    {
      'a/x.ts': ["import { D } from '../p/domain/d';", "import { K } from '../p/clock';", "import { U } from '../p/clockwork/u';"].join('\n'),
      'p/domain/d.ts': '',
      'p/clock.ts': '',
      'p/clockwork/u.ts': '',
    },
    model,
  );
  assert.deepEqual(
    found.map((v) => `${v.rule} ${v.target}`),
    ['private-import p/domain/d', 'private-import p/clock'],
  );
});

test('la superficie de pruebas es pública para una prueba e interior para producción', (t) => {
  const doubles = ['b/s.testing', 'b/testing', 'b/testing/fake'];
  assert.deepEqual(interiorOf(t, doubles, (i) => `a/x${i}.spec.ts`), []);
  assert.deepEqual(interiorOf(t, doubles, (i) => `a/x${i}.ts`), doubles);
  assert.deepEqual(interiorOf(t, ['b/nested/s.testing'], () => 'a/x.spec.ts'), ['b/nested/s.testing'], 'solo en la raíz de la carpeta');
  const edge = { fromFolder: 'a', toFolder: 'b', target: 'b/s.testing', fromSpec: true };
  assert.equal(EDGE_RULES[RULES.PRIVATE_IMPORT](compile(exampleModel()), edge), 'testing-surface');
});

test('el import de una prueba va a su clave :spec', (t) => {
  const found = violationsOf(t, { 'a/x.spec.ts': "import { S } from '../b/services/s';", 'b/services/s.ts': '' });
  assert.deepEqual(keysOf(found), ['private-import:spec|alpha|beta']);
});

test('un import comentado no es una dependencia', (t) => {
  const found = violationsOf(t, {
    'a/x.ts': ["/* import { S } from '../b/services/s'; */", "// import { T } from '../b/services/t';"].join('\n'),
    'b/services/s.ts': '',
    'b/services/t.ts': '',
  });
  assert.deepEqual(found, []);
});

test('un archivo de la raíz y un import que sale de la aplicación no cruzan ninguna frontera', (t) => {
  const found = violationsOf(t, {
    'main.ts': "import { S } from './b/services/s';",
    'a/x.ts': "import { Q } from '../../outside/q';",
    'b/services/s.ts': '',
  });
  assert.deepEqual(found, []);
});

test('un import dinámico cuenta como uno estático', (t) => {
  const found = violationsOf(t, { 'a/x.ts': "const s = await import('../b/services/s');", 'b/services/s.ts': '' });
  assert.deepEqual(keysOf(found), ['private-import|alpha|beta']);
});

test('fronteras de carpeta: strict exige superficie pública y notImportedBy prohíbe cualquier ruta', (t) => {
  const model = exampleModel({ folderBoundaries: { b: { strict: true, notImportedBy: ['b2'] } } });
  const found = violationsOf(
    t,
    {
      'b2/via-contracts.ts': "import { C } from '../b/contracts/c';",
      'b2/via-interior.ts': "import { I } from '../b/internal/i';",
      'b/from-strict.ts': "import { J } from '../b2/internal/j';",
      'a/other-group.ts': "import { K } from '../b/internal/k';",
    },
    model,
  );
  const byFile = Object.groupBy(found, (v) => v.file);
  assert.deepEqual(keysOf(byFile['b2/via-contracts.ts']), ['folder-forbidden-dependency|b2|b']);
  assert.deepEqual(keysOf(byFile['b2/via-interior.ts']), ['folder-forbidden-dependency|b2|b', 'folder-private-import|b2|b']);
  assert.deepEqual(keysOf(byFile['b/from-strict.ts']), ['folder-private-import|b|b2']);
  // Entre grupos distintos lo cuenta private-import, no la regla de carpeta.
  assert.deepEqual(keysOf(byFile['a/other-group.ts']), ['private-import|alpha|beta']);
});

test('un ciclo entre grupos se cuenta una vez, y una arista de prueba no lo forma', (t) => {
  const cyclic = violationsOf(t, {
    'a/x.ts': "import { BModule } from '../b/b.module';",
    'b/y.ts': "import { AModule } from '../a/a.module';",
  });
  assert.deepEqual(keysOf(cyclic), ['forbidden-dependency|beta|alpha', 'module-cycle|alpha|beta']);
  const onlyInTests = violationsOf(t, {
    'a/x.ts': "import { BModule } from '../b/b.module';",
    'b/y.spec.ts': "import { AModule } from '../a/a.module';",
  });
  assert.deepEqual(keysOf(onlyInTests), ['forbidden-dependency:spec|beta|alpha']);
});

test('registrar una entidad de otro grupo es foreign-entity-registration; en una prueba no cuenta', (t) => {
  const found = violationsOf(t, {
    'b/bee.entity.ts': "@Entity('bees')\nexport class Bee {}",
    'a/own.entity.ts': "@Entity('owns')\nexport class Own {}",
    'a/a.module.ts': 'TypeOrmModule.forFeature([Bee, Own]);',
    'a/a.spec.ts': 'TypeOrmModule.forFeature([Bee]);',
  });
  assert.deepEqual(keysOf(found), ['foreign-entity-registration|alpha|beta']);
  assert.equal(found[0].spec, 'Bee (b)');
});

test('entregar el manager a un servicio de otro grupo es cross-module-transaction, salvo por contracts/', (t) => {
  const service = (from) =>
    [
      `import { BService } from '${from}';`,
      'export class S {',
      '  constructor(private readonly bService: BService) {}',
      '  run(manager) { return this.bService.save(1, manager); }',
      '}',
    ].join('\n');
  const direct = violationsOf(t, { 'a/s.ts': service('../b/b.service'), 'b/b.service.ts': '' });
  assert.deepEqual(keysOf(direct), ['cross-module-transaction|alpha|beta', 'private-import|alpha|beta']);
  assert.equal(direct.find((v) => v.rule === RULES.CROSS_MODULE_TRANSACTION).spec, 'bService.save(…, manager)');
  const contracts = violationsOf(
    t,
    { 'a/s.ts': service('../contracts/b-registry'), 'contracts/b-registry.ts': 'export abstract class BService {}' },
    exampleModel({ groupOfFolder: { ...exampleModel().groupOfFolder, contracts: 'base' }, buildingBlocks: { folders: ['p', 'contracts'], except: [] } }),
  );
  assert.deepEqual(contracts, []);
});

test('un forwardRef en un módulo se cuenta por la clase a la que apunta', (t) => {
  const found = violationsOf(t, { 'a/a.module.ts': '@Module({ imports: [forwardRef(() => BModule)] })' });
  assert.deepEqual(keysOf(found), ['forward-ref|alpha|BModule']);
});

test('cada predicado dice por qué una arista no lo viola', () => {
  const m = compile(exampleModel({ folderBoundaries: { b: { strict: true, notImportedBy: [] } } }));
  const edge = (fromFolder, toFolder, target) => ({ fromFolder, toFolder, target });
  assert.equal(EDGE_RULES[RULES.FORBIDDEN_DEPENDENCY](m, edge('b', 'b2', 'b2/x')), 'same-group');
  assert.equal(EDGE_RULES[RULES.FORBIDDEN_DEPENDENCY](m, edge('a', 'b', 'b/x')), 'allowed');
  assert.equal(EDGE_RULES[RULES.FORBIDDEN_DEPENDENCY](m, edge('b', 'a', 'a/x')), null);
  assert.equal(EDGE_RULES[RULES.PRIVATE_IMPORT](m, edge('a', 'p', 'p/x')), 'building-block');
  assert.equal(EDGE_RULES[RULES.PRIVATE_IMPORT](m, edge('a', 'b', 'b/b.module')), 'public-surface');
  assert.equal(EDGE_RULES[RULES.PRIVATE_IMPORT](m, edge('a', null, 'main')), 'unmapped');
  assert.equal(EDGE_RULES[RULES.FOLDER_PRIVATE_IMPORT](m, edge('c', 'a', 'a/x')), 'not-strict');
  assert.equal(EDGE_RULES[RULES.FOLDER_PRIVATE_IMPORT](m, edge('a', 'b', 'b/x')), 'other-group');
  assert.equal(EDGE_RULES[RULES.FOLDER_PRIVATE_IMPORT](m, edge('b', 'b', 'b/x')), 'same-folder');
  assert.equal(EDGE_RULES[RULES.FOLDER_FORBIDDEN_DEPENDENCY](m, edge('b2', 'b', 'b/x')), 'not-excluded');
});

test('la identidad de una instancia no depende del modelo', (t) => {
  const facts = factsOf(t, { 'a/x.ts': "import { S } from '../b/services/s';", 'b/services/s.ts': '' });
  const asGroups = analyze(facts, exampleModel());
  const regrouped = analyze(
    facts,
    exampleModel({ groupOfFolder: { a: 'uno', b: 'dos', b2: 'dos', c: 'tres', p: 'base' }, dependencies: { uno: [], dos: [], tres: [], base: [] } }),
  );
  const privateOf = (list) => list.find((v) => v.rule === RULES.PRIVATE_IMPORT);
  assert.equal(privateOf(asGroups).id, privateOf(regrouped).id);
  assert.notEqual(`${privateOf(asGroups).from}`, `${privateOf(regrouped).from}`);
});
