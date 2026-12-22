#!/usr/bin/env node
/**
 * Escribe el inventario de acoplamiento del backend: el anexo 16-A de la guía de modularización con el código de ahora
 * (guía 16 §11).
 *
 *     npm run -s architecture:coupling-inventory                    lo escribe en la salida
 *     npm run architecture:coupling-inventory -- --out <archivo>    lo escribe en un archivo
 *
 * CI lo publica con cada cambio de `main`. No se confirma en el repositorio: cambia con cada import y chocaría en cada
 * fusión. Lee el árbol y el modelo del verificador de fronteras, así que no pueden decir cosas distintas.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import * as config from './module-boundaries.config.mjs';
import { readTree, refusalLines } from './boundaries/cli.mjs';
import { inventoryLines } from './boundaries/inventory.mjs';
import { analyze } from './boundaries/rules.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const APP = join('apps', 'backend', 'api', 'src', 'app');

const { values: options } = parseArgs({ options: { out: { type: 'string' } } });

const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
const isDirty = git('status', '--porcelain', '--', APP, 'tools/verify') !== '';
const version = `commit ${git('log', '-1', '--format=`%h` (%cs)')}${isDirty ? ', con cambios sin confirmar' : ''}`;

const read = readTree({ appRoot: join(ROOT, APP), config });
if (read.refused) {
  refusalLines(read.refused).forEach((line) => console.error(line));
  process.exitCode = 1;
} else {
  const lines = inventoryLines({ ...read, violations: analyze(read.facts, read.model) }, version);
  const text = `${lines.join('\n').trimEnd()}\n`;
  if (options.out) writeFileSync(options.out, text);
  else process.stdout.write(text);
}
