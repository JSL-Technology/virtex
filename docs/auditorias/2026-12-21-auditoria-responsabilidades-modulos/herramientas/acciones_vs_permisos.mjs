#!/usr/bin/env node
/**
 * Genera los datos de los anexos de la auditoría: acciones, permisos, lecturas, roles y navegación.
 *
 * Uso: node acciones_vs_permisos.mjs <raíz del repositorio> <salida.json> [grafo.json] [acciones.json]
 *
 * El análisis nació aquí y ahora vive en `tools/verify/support/screen-actions.mjs`, porque lo usa el
 * control de CI `npm run verify:screen-permissions`. Este archivo solo guarda sus resultados.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [root, outPath, graphPath, everyPath] = process.argv.slice(2);
if (!root || !outPath) {
  console.error('Uso: node acciones_vs_permisos.mjs <raíz del repositorio> <salida.json> [grafo.json] [acciones.json]');
  process.exit(2);
}
const support = (name) => import(pathToFileURL(path.join(path.resolve(root), 'tools/verify/support', name)).href);
const { readClientScreens } = await support('client-screens.mjs');
const { analyseScreenActions } = await support('screen-actions.mjs');

const { acciones, grafo, ...result } = await analyseScreenActions(path.resolve(root), readClientScreens(path.resolve(root)), {
  graph: Boolean(graphPath),
});
const write = (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, 1));
write(outPath, result);
if (graphPath) write(graphPath, grafo);
if (everyPath) write(everyPath, acciones);
console.log(JSON.stringify(result.resumen, null, 1));
