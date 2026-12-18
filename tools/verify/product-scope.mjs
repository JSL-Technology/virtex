#!/usr/bin/env node
/**
 * Every controller says which platform module it belongs to (docs/arquitectura/15, ADR-0025).
 *
 * `ProductAccessGuard` lets a request in only when the company it acts in works, in service, under
 * a product whose definition runs on the route's module (`PRODUCT_DEFINITIONS`). A controller that
 * declares nothing is refused at runtime — every request it receives answers 403. This catches it
 * at build time, and also catches the declaration that would be worse than none: a module other than
 * the one its folder belongs to, which would let in products that do not run on the code it holds.
 *
 * Rules, per controller class (a class decorated with `@Controller`):
 *   1. exactly one `@InModule('<module>')` among its decorators;
 *   2. `<module>` is `PRODUCT_MODULE_OF_FOLDER[<folder>]`, the module the boundaries gate gives its folder;
 *   3. a `@ForProducts(...)` anywhere in the file names products of the catalogue (`PRODUCT_CODES`).
 *
 *     npm run verify:product-scope
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRODUCT_MODULE_OF_FOLDER } from './module-boundaries.config.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const APP = join(ROOT, 'apps', 'backend', 'api', 'src', 'app');

const contract = readFileSync(join(ROOT, 'libs', 'shared', 'types', 'src', 'lib', 'contracts', 'product-catalog.contract.ts'), 'utf8');
const listStart = contract.indexOf('PRODUCT_CODES = [');
const PRODUCT_CODES = new Set(
  [...contract.slice(listStart, contract.indexOf('] as const', listStart)).matchAll(/'([a-z][a-z0-9-]*)'/g)].map((m) => m[1]),
);

function controllers(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return controllers(path);
    return name.endsWith('.controller.ts') && !name.endsWith('.spec.ts') ? [path] : [];
  });
}

/** The decorators stacked on the class whose `@Controller(` is at `index`: the lines right above it. */
function decoratorStack(lines, index) {
  const stack = [lines[index]];
  for (let i = index - 1; i >= 0; i--) {
    const line = lines[i];
    if (!line.trim() || line.trim().endsWith('*/') || line.startsWith('import ') || line.startsWith('export ')) break;
    stack.unshift(line);
  }
  return stack.join('\n');
}

const problems = [];
let classes = 0;
for (const file of controllers(APP)) {
  const where = relative(ROOT, file);
  const folder = relative(APP, file).split('/')[0];
  const expected = PRODUCT_MODULE_OF_FOLDER[folder];
  const source = readFileSync(file, 'utf8');
  const lines = source.split('\n');

  lines.forEach((line, index) => {
    if (!/^@Controller\(/.test(line)) return;
    classes++;
    const declared = [...decoratorStack(lines, index).matchAll(/@InModule\('([a-z]+)'\)/g)].map((m) => m[1]);
    if (declared.length !== 1) {
      problems.push(`${where}:${index + 1}: el controlador declara ${declared.length} @InModule; debe declarar uno`);
    } else if (!expected) {
      problems.push(`${where}: la carpeta «${folder}» no está en PRODUCT_MODULE_OF_FOLDER`);
    } else if (declared[0] !== expected) {
      problems.push(`${where}:${index + 1}: declara @InModule('${declared[0]}') y su carpeta es del módulo «${expected}»`);
    }
  });

  for (const match of source.matchAll(/@ForProducts\(([^)]*)\)/g)) {
    const named = [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    if (!named.length) problems.push(`${where}: @ForProducts() sin productos`);
    for (const code of named) {
      if (!PRODUCT_CODES.has(code)) problems.push(`${where}: @ForProducts nombra «${code}», que no es un producto del catálogo`);
    }
  }
}

if (problems.length) {
  console.error(`✗ verify:product-scope: ${problems.length} problema(s) en ${classes} controladores:\n`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(`✓ Los ${classes} controladores declaran su módulo, el de su carpeta; ningún producto desconocido.`);
