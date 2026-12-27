/**
 * Permisos escritos a mano en los clientes contra el catálogo del servidor.
 *
 * Uso: node permisos.mjs
 *
 * El catálogo vive en `apps/backend/api/src/app/shared/permissions`. Los clientes no lo importan:
 * escriben el permiso como texto. Un texto que no existe en el catálogo es un botón, un menú o una
 * ruta que nadie verá nunca (o que se compara con algo que el servidor ya no entrega).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('../../../../', import.meta.url).pathname;
const API = join(ROOT, 'apps/backend/api/src/app');
const SKIP = new Set(['node_modules', 'dist', 'migrations', '.angular']);

function files(dir, test) {
  return readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name)) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path, test);
    return test(path) ? [path] : [];
  });
}

const catalogue = new Map();
for (const file of files(join(API, 'shared/permissions'), (path) => path.endsWith('.permissions.ts'))) {
  for (const [, key, value] of readFileSync(file, 'utf8').matchAll(/^\s*([A-Z0-9_]+):\s*'([a-z0-9_*:.-]+)'/gm)) catalogue.set(value, key);
}

const LITERAL = /['"`]([a-z][a-z0-9_]*(?::[a-z0-9_]+)+)['"`]/g;
const families = new Set([...catalogue.keys()].map((value) => value.split(':')[0]));
const spec = (path) => /\.(spec|stories)\.ts$|\/testing\//.test(path);

for (const [name, dir] of [
  ['API (literales fuera del catálogo)', API],
  ['Cliente web', join(ROOT, 'apps/core/client-web/src/app')],
  ['Caja', join(ROOT, 'apps/pos/src')],
]) {
  const seen = new Map();
  const unknown = [];
  for (const file of files(dir, (path) => /\.(ts|html)$/.test(path) && !spec(path) && !path.includes('shared/permissions'))) {
    readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
      if (/^\s*(\*|\/\/)/.test(line)) return;
      for (const [, value] of line.matchAll(LITERAL)) {
        if (!families.has(value.split(':')[0])) continue;
        const at = `${relative(ROOT, file)}:${index + 1}`;
        if (catalogue.has(value)) seen.set(value, [...(seen.get(value) ?? []), at]);
        else unknown.push(`${value}  ${at}`);
      }
    });
  }
  const uses = [...seen.values()].reduce((sum, list) => sum + list.length, 0);
  console.log(`\n== ${name}: ${uses} usos escritos a mano de ${seen.size} permisos (catálogo: ${catalogue.size})`);
  console.log(`   que no están en el catálogo: ${unknown.length}`);
  unknown.forEach((line) => console.log(`   ${line}`));
}
