// El modelo: la configuración en forma de datos, y lo que se rechaza de ella antes de medir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile, configProblems, modelFromConfig } from './model.mjs';
import { SURFACE, TESTING, TEST_FILES, exampleConfig, exampleModel } from './test-support.mjs';

const TREE = { folders: ['a', 'b', 'p'], files: ['a/x.ts', 'b/services/s.ts', 'p/date.ts', 'p/clock.ts', 'p/rules/r.ts'] };

test('el modelo lleva la configuración como datos', () => {
  const config = exampleConfig({ BUILDING_BLOCKS: { folders: ['p'], except: ['p/rules', 'p/clock'] } });
  const model = modelFromConfig(config);
  assert.deepEqual(model.groupOfFolder, config.CONTEXT_OF_FOLDER);
  assert.deepEqual(model.dependencies, config.CONTEXT_DEPENDENCIES);
  assert.deepEqual(model.buildingBlocks, { folders: ['p'], except: ['p/clock', 'p/rules'] });
  assert.deepEqual(model.publicSurface, SURFACE.map((re) => re.source));
  assert.deepEqual(model.testingSurface, TESTING.map((re) => re.source));
  assert.deepEqual(model.testFiles, TEST_FILES.map((re) => re.source));
  assert.deepEqual(model.platformDependencies, config.PLATFORM_DEPENDENCIES);
  assert.equal(model.schemaFolder, 'p');
  assert.deepEqual(JSON.parse(JSON.stringify(model)), model);
});

test('el modelo lleva la dueña de cada tabla sin entidad y las funciones que reciben un nombre', () => {
  const receivers = [{ module: 'p/ownership', function: 'assertOwns', argument: 1 }];
  const listed = [
    { owner: 'a', reason: 'x', tables: ['uno', 'control_plane.dos'] },
    { owner: 'b', reason: 'x', tables: ['tres'], requires: 'vector' },
  ];
  const model = modelFromConfig(exampleConfig({ TABLES_WITHOUT_ENTITY: listed, TABLE_NAME_RECEIVERS: receivers }));
  assert.deepEqual(model.tablesWithoutEntity, { 'public.uno': 'a', 'control_plane.dos': 'a', 'public.tres': 'b' });
  assert.deepEqual(model.tableNameReceivers, receivers);
  assert.equal(compile(model).listedOwner('public.tres'), 'b');
  assert.equal(compile(model).listedOwner('constructor'), undefined);
});

test('es código de prueba un .spec.ts, un .testing.ts y lo que hay en una carpeta testing, y nada más', () => {
  const m = compile(exampleModel());
  for (const file of ['a/x.spec.ts', 'a/x.testing.ts', 'a/testing/clock.ts', 'a/deep/testing/nested/db.ts']) assert.equal(m.isTest(file), true, file);
  for (const file of ['a/x.ts', 'a/spec.ts', 'a/testing.ts', 'a/ab-testing/x.ts', 'a/contesting/x.ts']) assert.equal(m.isTest(file), false, file);
  // La ruta de un import no lleva extensión, y puede ser el índice de la carpeta.
  for (const target of ['a/x.testing', 'a/testing/clock', 'a/testing']) assert.equal(m.isTestModule(target), true, target);
  for (const target of ['a/x', 'a', 'a/contesting']) assert.equal(m.isTestModule(target), false, target);
});

test('el módulo de producto no interviene en el modelo', () => {
  const before = modelFromConfig(exampleConfig());
  const after = modelFromConfig(exampleConfig({ PRODUCT_MODULE_OF_FOLDER: { a: 'otro', b: 'otro', p: 'otro' } }));
  assert.deepEqual(after, before);
});

test('el modelo es una copia: cambiarlo no cambia la configuración', () => {
  const config = exampleConfig({ FOLDER_BOUNDARIES: { b: { strict: true, notImportedBy: ['a'] } } });
  const model = modelFromConfig(config);
  model.dependencies.alpha.push('x');
  model.buildingBlocks.folders.push('x');
  model.folderBoundaries.b.notImportedBy.push('x');
  model.platformDependencies.p.push('x');
  assert.deepEqual(config.CONTEXT_DEPENDENCIES.alpha, ['beta', 'base']);
  assert.deepEqual(config.BUILDING_BLOCKS.folders, ['p']);
  assert.deepEqual(config.FOLDER_BOUNDARIES.b.notImportedBy, ['a']);
  assert.deepEqual(config.PLATFORM_DEPENDENCIES.p, []);
});

test('una configuración que describe el árbol no tiene problemas', () => {
  assert.deepEqual(configProblems(exampleConfig(), TREE), []);
});

test('los dos mapas son exactos, y el problema dice cuál no lo es', () => {
  const folders = [...TREE.folders, 'nueva'];
  assert.deepEqual(configProblems(exampleConfig(), { ...TREE, folders }), [
    'Carpetas sin entrada en PRODUCT_MODULE_OF_FOLDER: nueva',
    'Carpetas sin entrada en CONTEXT_OF_FOLDER: nueva',
  ]);
  const ghost = { a: 'x', b: 'x', p: 'x', fantasma: 'x' };
  assert.deepEqual(configProblems(exampleConfig({ PRODUCT_MODULE_OF_FOLDER: ghost }), TREE), [
    'Entradas de PRODUCT_MODULE_OF_FOLDER sin carpeta: fantasma',
  ]);
  // Una carpeta con nombre de propiedad heredada no cuenta como mapeada.
  assert.deepEqual(configProblems(exampleConfig(), { ...TREE, folders: [...TREE.folders, 'constructor'] }).length, 2);
});

test('el grafo nombra los contextos del mapa, ni uno más ni uno menos', () => {
  assert.deepEqual(configProblems(exampleConfig({ CONTEXT_DEPENDENCIES: { alpha: ['beta'], base: [], viejo: ['otro'] } }), TREE), [
    'Contextos de CONTEXT_OF_FOLDER sin entrada en CONTEXT_DEPENDENCIES: beta',
    'Contextos de CONTEXT_DEPENDENCIES sin ninguna carpeta: viejo',
    'CONTEXT_DEPENDENCIES nombra contextos que no declara: alpha → beta, viejo → otro',
  ]);
});

test('un ciclo en el grafo de destino es un error de configuración', () => {
  const cyclic = exampleConfig({ CONTEXT_DEPENDENCIES: { alpha: ['beta'], beta: ['base'], base: ['alpha'] } });
  assert.deepEqual(configProblems(cyclic, TREE), ['CONTEXT_DEPENDENCIES tiene un ciclo: alpha → beta → base → alpha']);
});

test('las capas son de todas las carpetas de la plataforma y de ninguna otra', () => {
  // Con otra carpeta en la plataforma, `q`, y una entrada de `a`, que no es de ella.
  const wider = { CONTEXT_OF_FOLDER: { a: 'alpha', b: 'beta', p: 'base', q: 'base' }, PRODUCT_MODULE_OF_FOLDER: { a: 'x', b: 'x', p: 'x', q: 'x' } };
  const tree = { ...TREE, folders: ['a', 'b', 'p', 'q'] };
  const withLayers = (layers) => configProblems(exampleConfig({ ...wider, PLATFORM_DEPENDENCIES: layers }), tree);
  assert.deepEqual(withLayers({ p: [], q: ['p'] }), []);
  assert.deepEqual(withLayers({ p: ['q'], a: [] }), [
    'Carpetas de base sin entrada en PLATFORM_DEPENDENCIES: q',
    'Entradas de PLATFORM_DEPENDENCIES que no son carpetas de base: a',
    'PLATFORM_DEPENDENCIES nombra carpetas que no declara: p → q',
  ]);
  assert.deepEqual(withLayers({ p: ['q'], q: ['p'] }), ['PLATFORM_DEPENDENCIES tiene un ciclo: p → q → p']);
});

test('las piezas de construcción, sus excepciones y las fronteras por carpeta existen', () => {
  const stale = exampleConfig({
    BUILDING_BLOCKS: { folders: ['p', 'q'], except: ['p/clock', 'p/rules', 'p/se-fue', 'a/x'] },
    FOLDER_BOUNDARIES: { b: { strict: true, notImportedBy: ['a', 'w'] }, z: { strict: true, notImportedBy: [] } },
  });
  assert.deepEqual(configProblems(stale, TREE), [
    'BUILDING_BLOCKS.folders nombra carpetas que no existen: q',
    'BUILDING_BLOCKS.except nombra rutas fuera de esas carpetas: a/x',
    'BUILDING_BLOCKS.except nombra rutas que no existen: p/se-fue',
    'FOLDER_BOUNDARIES nombra carpetas que no existen: w, z',
  ]);
});

test('la carpeta del esquema existe, y cada tabla sin entidad tiene una dueña, un motivo y una entrada', () => {
  assert.deepEqual(configProblems(exampleConfig({ SCHEMA_FOLDER: 'database' }), TREE), ['SCHEMA_FOLDER nombra una carpeta que no existe: database']);
  const listed = [
    { owner: 'a', reason: 'x', tables: ['uno', 'dos'] },
    { owner: 'z', reason: 'x', tables: ['tres'] },
    { owner: 'b', reason: ' ', tables: ['cuatro', 'public.uno'] },
  ];
  assert.deepEqual(configProblems(exampleConfig({ TABLES_WITHOUT_ENTITY: listed }), TREE), [
    'TABLES_WITHOUT_ENTITY nombra dueñas que no son carpetas: z',
    'TABLES_WITHOUT_ENTITY no dice el motivo de: cuatro, public.uno',
    'TABLES_WITHOUT_ENTITY repite: public.uno',
  ]);
});
