// El modelo: la configuración en forma de datos, y los mapas de carpetas exactos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapProblems, modelFromConfig } from './model.mjs';
import { SURFACE } from './test-support.mjs';

const config = () => ({
  PRODUCT_MODULE_OF_FOLDER: { a: 'alpha', b: 'beta', p: 'plataforma', q: 'plataforma' },
  ALLOWED_DEPENDENCIES: { alpha: ['plataforma', 'beta'], beta: ['plataforma'], plataforma: [] },
  PUBLIC_SURFACE: SURFACE,
  PUBLIC_SURFACE_EXEMPT_TARGETS: ['plataforma'],
  FOLDER_BOUNDARIES: { b: { strict: true, notImportedBy: ['a'] } },
});

test('el modelo lleva la configuración como datos', () => {
  const model = modelFromConfig(config());
  assert.deepEqual(model.groupOfFolder, config().PRODUCT_MODULE_OF_FOLDER);
  assert.deepEqual(model.buildingBlocks, { folders: ['p', 'q'], except: [] });
  assert.deepEqual(model.publicSurface, SURFACE.map((re) => re.source));
  assert.deepEqual(JSON.parse(JSON.stringify(model)), model);
});

test('el modelo es una copia: cambiarlo no cambia la configuración', () => {
  const source = config();
  const model = modelFromConfig(source);
  model.dependencies.alpha.push('x');
  model.folderBoundaries.b.notImportedBy.push('x');
  assert.deepEqual(source.ALLOWED_DEPENDENCIES.alpha, ['plataforma', 'beta']);
  assert.deepEqual(source.FOLDER_BOUNDARIES.b.notImportedBy, ['a']);
});

test('un mapa de carpetas es exacto: ni carpetas sin entrada ni entradas sin carpeta', () => {
  assert.deepEqual(mapProblems(['a', 'b', 'nueva'], { a: 'x', b: 'y', fantasma: 'z' }), {
    unmapped: ['nueva'],
    stale: ['fantasma'],
  });
  // Una carpeta con nombre de propiedad heredada no cuenta como mapeada.
  assert.deepEqual(mapProblems(['constructor'], {}).unmapped, ['constructor']);
});
