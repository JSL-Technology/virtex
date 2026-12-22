/**
 * Apoyo de las pruebas del verificador: árboles de ejemplo en un directorio temporal y un modelo
 * pequeño con el que razonar.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { extractFacts } from './extract.mjs';
import { MODEL_FORMAT, compile } from './model.mjs';
import { analyze } from './rules.mjs';
import { listSourceFiles, readSources, topLevelFolders } from './source.mjs';
import { PUBLIC_SURFACE, TESTING_SURFACE, TEST_FILES } from '../module-boundaries.config.mjs';

/** Escribe `files` (ruta → texto) en un directorio temporal que se borra al terminar la prueba. */
export function tree(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'boundaries-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeTree(root, files);
  return root;
}

export function writeTree(root, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

/** Lo que publica una carpeta: la superficie de la configuración real, para razonar con la misma. */
export { PUBLIC_SURFACE as SURFACE, TESTING_SURFACE as TESTING, TEST_FILES } from '../module-boundaries.config.mjs';

/**
 * Una configuración pequeña y correcta: `alpha` (carpeta `a`) depende de `beta` (carpeta `b`), y los dos
 * de `base` (carpeta `p`), que es una pieza de construcción.
 */
export function exampleConfig(overrides = {}) {
  return {
    PRODUCT_MODULE_OF_FOLDER: { a: 'producto', b: 'producto', p: 'producto' },
    CONTEXT_OF_FOLDER: { a: 'alpha', b: 'beta', p: 'base' },
    CONTEXT_DEPENDENCIES: { alpha: ['beta', 'base'], beta: ['base'], base: [] },
    BUILDING_BLOCKS: { folders: ['p'], except: [] },
    PUBLIC_SURFACE,
    TESTING_SURFACE,
    TEST_FILES,
    FOLDER_BOUNDARIES: {},
    PLATFORM_CONTEXT: 'base',
    PLATFORM_DEPENDENCIES: { p: [] },
    SCHEMA_FOLDER: 'p',
    TABLES_WITHOUT_ENTITY: [],
    TABLE_NAME_RECEIVERS: [],
    ...overrides,
  };
}

/**
 * Cuatro grupos: `alpha` (carpeta `a`) depende de `beta` y de `base`; `beta` (carpetas `b` y `b2`)
 * solo de `base`; `gamma` (carpeta `c`) solo de `base`; `base` (carpeta `p`) es una pieza de construcción.
 */
export function exampleModel(overrides = {}) {
  return {
    format: MODEL_FORMAT,
    grouping: 'example',
    groupOfFolder: { a: 'alpha', b: 'beta', b2: 'beta', c: 'gamma', p: 'base' },
    dependencies: { alpha: ['base', 'beta'], beta: ['base'], gamma: ['base'], base: [] },
    buildingBlocks: { folders: ['p'], except: [] },
    publicSurface: PUBLIC_SURFACE.map((re) => re.source),
    testingSurface: TESTING_SURFACE.map((re) => re.source),
    testFiles: TEST_FILES.map((re) => re.source),
    folderBoundaries: {},
    platformDependencies: { p: [] },
    schemaFolder: 'p',
    tablesWithoutEntity: {},
    tableNameReceivers: [],
    ...overrides,
  };
}

/** Una entidad de ejemplo: `entity('Invoice', 'invoices')`. */
export const entity = (className, table, schema) =>
  `import { Entity } from 'typeorm';\n@Entity({ name: '${table}'${schema ? `, schema: '${schema}'` : ''} })\nexport class ${className} {}`;

/** Los hechos de un árbol de ejemplo. */
export function factsOf(t, files, model = exampleModel()) {
  const root = tree(t, files);
  return extractFacts(readSources(root, listSourceFiles(root)), new Set(topLevelFolders(root)), compile(model));
}

/** Las violaciones de un árbol de ejemplo con un modelo. */
export function violationsOf(t, files, model = exampleModel()) {
  return analyze(factsOf(t, files, model), model);
}

/** Las claves `regla|origen|destino` de unas violaciones, ordenadas. */
export const keysOf = (violations) => violations.map((v) => `${v.rule}|${v.from}|${v.to}`).sort();
