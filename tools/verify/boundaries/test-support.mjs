/**
 * Apoyo de las pruebas del verificador: árboles de ejemplo en un directorio temporal y un modelo
 * pequeño con el que razonar.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { extractFacts } from './extract.mjs';
import { MODEL_FORMAT } from './model.mjs';
import { analyze } from './rules.mjs';
import { listSourceFiles, readSources, topLevelFolders } from './source.mjs';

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

/** La superficie pública de una carpeta, como la declara la configuración real. */
export const SURFACE = [/^[^/]+\/[^/]+\.module(\.ts)?$/, /^[^/]+\/contracts\//, /^[^/]+\/ports\//, /^[^/]+\/events\//];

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
    publicSurface: SURFACE.map((re) => re.source),
    testingSurface: [],
    folderBoundaries: {},
    ...overrides,
  };
}

/** Los hechos de un árbol de ejemplo. */
export function factsOf(t, files) {
  const root = tree(t, files);
  return extractFacts(readSources(root, listSourceFiles(root)), new Set(topLevelFolders(root)));
}

/** Las violaciones de un árbol de ejemplo con un modelo. */
export function violationsOf(t, files, model = exampleModel()) {
  return analyze(factsOf(t, files), model);
}

/** Las claves `regla|origen|destino` de unas violaciones, ordenadas. */
export const keysOf = (violations) => violations.map((v) => `${v.rule}|${v.from}|${v.to}`).sort();
