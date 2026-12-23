#!/usr/bin/env node
/**
 * El servidor dice QUÉ es algo; el cliente decide A DÓNDE se va (auditoría de diciembre de 2026,
 * hallazgo V-34).
 *
 * El servidor escribía a mano direcciones que son del cliente. Cuando una pantalla cambiaba de sitio, el
 * aviso, el artículo de ayuda o el enlace del correo seguían llevando al sitio viejo, y nada lo decía: la
 * aprobación de un asiento abría «Página no encontrada» y confirmar un correo nuevo no hacía nada.
 *
 * ## Qué comprueba
 *
 * El catálogo `libs/shared/types/src/lib/contracts/destinations.contract.ts` es la única lista de
 * direcciones. Este control falla si:
 *
 * 1. el código, una plantilla o un artículo del servidor escribe la dirección de una pantalla del cliente.
 *    `mail/frontend-url.service.ts` construye los enlaces que salen del producto: sus pantallas las toma
 *    del catálogo y sus páginas públicas las comprueba `app.routes.links.spec.ts`;
 * 2. una de las que quedan por corregir no abre ninguna pantalla declarada;
 * 3. el catálogo tiene un nombre que nadie usa.
 *
 * Que cada nombre del catálogo abre su pantalla, y que esa pantalla lee lo que lleva la dirección, lo
 * recorre `core/navigation/destinations.spec.ts` en el cliente.
 *
 * ## El trinquete
 *
 * `destinations.baseline.json` lista las que quedan, con su motivo. Solo puede acortarse.
 *
 * ## Cómo se arregla un fallo
 *
 * Se envía `destination: { type: 'invoice', id }` en lugar de la dirección. Si es un sitio al que aún no se
 * podía ir, se añade al catálogo. En la pantalla: `[appRecordLink]` para el nombre de un registro,
 * `[appOpens]` para un enlace que hace algo, `Destinations.open` desde código.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { walkFiles } from './support/api-routes.mjs';
import { readClientScreens } from './support/client-screens.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(HERE, '..', '..');
const ts = createRequire(join(ROOT, 'package.json'))('typescript');
const API = 'apps/backend/api/src';
const CONTRACT = 'libs/shared/types/src/lib/contracts/destinations.contract.ts';
const OWN_LINKS = `${API}/app/mail/frontend-url.service.ts`;
/** Un control que deja de leer archivos da verde sin mirar nada: por debajo de esto, falla. */
const MINIMUM_FILES = 1500;

const baseline = JSON.parse(readFileSync(join(HERE, 'destinations.baseline.json'), 'utf8')).pendientes;
const { modulos, ajustes } = readClientScreens(ROOT);
const screens = modulos.flatMap((module) => module.rutas.map((route) => route.path));
const sections = new Set(ajustes.map((section) => section.id));

/** `/invoices/:id/edit` y `/invoices/:x/edit` son la misma pantalla. */
const shape = (path) => path.split('/').filter(Boolean).map((part) => (part.startsWith(':') ? ':' : part)).join('/');
const declared = new Set(screens.map(shape));
const firstSegments = [...new Set(screens.map((path) => path.split('/')[1])), 'settings'].filter(Boolean);
/** Con o sin la empresa delante: `/e/nortex/invoices`. */
const ADDRESS = new RegExp(`^(?:/e/[^/]+)?/(?:${firstSegments.join('|')})(?=[/?#]|$)|^/?#settings(?=/|$)`);
const IN_PROSE = new RegExp(`(?:\\]\\(|href=["'])((?:/(?:${firstSegments.join('|')})(?=[/?#)"'])|#settings/)[^)"'\\s]*)`, 'g');

const opens = (address) => {
  const [path, fragment] = address.replace(/^\/e\/[^/]+/, '').split('#');
  const section = /^settings\/([\w-]+)/.exec(fragment ?? path.replace(/^\//, ''))?.[1];
  if (section) return sections.has(section);
  return declared.has(shape(path.split('?')[0]));
};

/** Lo que dice una cadena, con `:x` donde lleva un valor. */
const textOf = (node) => (ts.isTemplateExpression(node) ? node.head.text + node.templateSpans.map((span) => `:x${span.literal.text}`).join('') : node.text);

function* addressesOf(file, source) {
  if (!file.endsWith('.ts')) {
    for (const match of source.matchAll(IN_PROSE)) yield { address: match[1], line: source.slice(0, match.index).split('\n').length };
    return;
  }
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const found = [];
  const visit = (node) => {
    // `@Controller('invoices')`, `@Get('…')`: rutas del servidor. Y un import no lleva a nadie a ningún sitio.
    if (ts.isDecorator(node) || ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isTemplateExpression(node) || ts.isStringLiteralLike(node)) {
      // `${origen}/invoices/…`: lo que va delante es el sitio, no parte de la dirección.
      const address = textOf(node).replace(/^:x(?=[/#])/, '');
      // `…/inventory/stock-ledger.service.ts` es un archivo, no una pantalla.
      if (ADDRESS.test(address) && !address.endsWith('.ts')) found.push({ address, line: tree.getLineAndCharacterOfPosition(node.getStart()).line + 1 });
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  yield* found;
}

const problems = [];
const pending = new Map(baseline.map((entry) => [`${entry.archivo} ${entry.direccion}`, entry]));
const seen = new Set();
let files = 0;
let everything = '';

for (const full of walkFiles(join(ROOT, API))) {
  const file = relative(ROOT, full).replaceAll('\\', '/');
  if (!/\.(ts|md|hbs)$/.test(file) || /\.(spec|test)\.ts$|\/testing\//.test(file)) continue;
  files += 1;
  const source = readFileSync(full, 'utf8');
  everything += source;
  // Una migración lee las direcciones que se guardaron en su día: están congeladas a propósito.
  if (file === OWN_LINKS || file.includes('/migrations/')) continue;
  for (const { address, line } of addressesOf(file, source)) {
    const key = `${file} ${address}`;
    seen.add(key);
    if (!pending.has(key)) problems.push(`${file}:${line}: escribe la dirección «${address}»; envía qué es (\`destination\`)`);
    else if (!opens(address)) problems.push(`${file}:${line}: «${address}» no abre ninguna pantalla`);
  }
}

for (const [key, { motivo }] of pending) {
  if (!motivo?.trim()) problems.push(`destinations.baseline.json: ${key} no dice por qué`);
  if (!seen.has(key)) problems.push(`destinations.baseline.json: ${key} ya está resuelta; quítala de la lista`);
}

const compiled = ts.transpileModule(readFileSync(join(ROOT, CONTRACT), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { DESTINATIONS } = await import(`data:text/javascript,${encodeURIComponent(compiled.outputText)}`);
for (const full of walkFiles(join(ROOT, 'apps/core/client-web/src/app')))
  if (/\.(ts|html)$/.test(full) && !full.endsWith('.spec.ts')) everything += readFileSync(full, 'utf8');
for (const name of Object.keys(DESTINATIONS))
  if (!everything.includes(`'${name}'`) && !everything.includes(`opens: ${name}\n`)) problems.push(`${CONTRACT}: nadie lleva a «${name}»`);

if (files < MINIMUM_FILES) problems.push(`el control solo leyó ${files} archivos del servidor (se esperaban al menos ${MINIMUM_FILES}); algo cambió de sitio`);

console.log(`destinations: ${Object.keys(DESTINATIONS).length} destinos; ${files} archivos del servidor; ${seen.size} direcciones escritas a mano.`);
if (problems.length) {
  console.error(`\n${problems.length} problemas:`);
  for (const problem of problems) console.error(`  ${problem}`);
  console.error('\nCómo se arregla: cabecera de tools/verify/destinations.mjs.');
  process.exit(1);
}
console.log('destinations: OK');
