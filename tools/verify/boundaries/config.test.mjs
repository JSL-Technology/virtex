// La configuración real: describe el árbol de hoy, y el plan dice lo mismo que ella.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as config from '../module-boundaries.config.mjs';
import { configProblems } from './model.mjs';
import { listSourceFiles, topLevelFolders } from './source.mjs';

const at = (path) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));
const APP = at('apps/backend/api/src/app');
const PLAN = 'docs/arquitectura/03-dominios-y-contextos.md';

test('la configuración describe el árbol de hoy', () => {
  assert.deepEqual(configProblems(config, { folders: topLevelFolders(APP), files: listSourceFiles(APP) }), []);
});

/** Los nombres entre comillas invertidas de un texto. */
const names = (text) => [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]);

/** La tabla de contextos de 03 §1: contexto → sus carpetas y de qué depende, con la «base» desarrollada. */
function planned(text) {
  const base = names(text.match(/«Base» significa ([^.]+)\./)[1]);
  const section = text.slice(text.indexOf('## 1. '), text.indexOf('## 2. '));
  const contexts = {};
  for (const row of section.matchAll(/^\|[^|]*\|\s*`([^`]+)`\s*\|([^|]*)\|([^|]*)\|$/gm)) {
    const [, context, folders, dependencies] = row;
    contexts[context] = {
      folders: names(folders).sort(),
      dependencies: [...(/\bbase\b/.test(dependencies) ? base : []), ...names(dependencies)].sort(),
    };
  }
  return contexts;
}

/** La tabla de capas de 03 §3: cada carpeta de la plataforma y de cuáles depende, con las piezas desarrolladas. */
function plannedLayers(text) {
  const start = text.indexOf('### Las capas de la plataforma');
  const section = text.slice(start, text.indexOf('\n## ', start));
  const layers = {};
  for (const [, folders, dependencies] of section.matchAll(/^\|([^|]*)\|([^|]*)\|$/gm)) {
    const blocks = /\bpiezas\b/.test(dependencies) ? config.BUILDING_BLOCKS.folders : [];
    for (const folder of names(folders)) layers[folder] = [...blocks, ...names(dependencies)].sort();
  }
  return layers;
}

test(`la tabla de capas de ${PLAN} §3 es la de la configuración`, () => {
  const declared = Object.fromEntries(Object.entries(config.PLATFORM_DEPENDENCIES).map(([folder, list]) => [folder, [...list].sort()]));
  assert.deepEqual(plannedLayers(readFileSync(at(PLAN), 'utf8')), declared);
});

test(`la tabla de contextos de ${PLAN} §1 es la de la configuración`, () => {
  const declared = Object.fromEntries(
    Object.entries(config.CONTEXT_DEPENDENCIES).map(([context, dependencies]) => [
      context,
      {
        folders: Object.keys(config.CONTEXT_OF_FOLDER)
          .filter((folder) => config.CONTEXT_OF_FOLDER[folder] === context)
          .sort(),
        dependencies: [...dependencies].sort(),
      },
    ]),
  );
  assert.deepEqual(planned(readFileSync(at(PLAN), 'utf8')), declared);
});
