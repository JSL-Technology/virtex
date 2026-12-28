#!/usr/bin/env node
/**
 * Ninguna acción con consecuencias se ejecuta sin que la persona sepa qué va a pasar (auditoría de
 * diciembre de 2026, hallazgo V-31).
 *
 * ## Qué comprueba
 *
 * El nivel de aviso de cada acción se declara por ruta en un solo sitio,
 * `libs/shared/types/src/lib/contracts/consequences.contract.ts`. Este control cruza ese catálogo con los
 * controladores de la API y con las llamadas del ERP y de la caja. Falla si:
 *
 * 1. una aplicación llama a una ruta que actúa y nadie declaró su nivel. Actúa la que borra, la que cambia
 *    el estado de un registro (`POST …/:id/verbo`) y todo `POST` que no crea en una colección;
 * 2. el método que llama a una ruta de nivel `ask` o `undo` no recibe el `Consent` de esa acción: es la
 *    prueba de que se preguntó, o de que se ofreció deshacer;
 * 3. alguien fabrica un `Consent` fuera de las superficies que preguntan;
 * 4. el catálogo nombra una ruta que la API no tiene o que ninguna aplicación llama, o un «Deshacer» que no
 *    existe;
 * 5. falta un texto en algún idioma, sus huecos no son los que el catálogo declara, o el botón no nombra la
 *    acción («Aceptar»).
 *
 * Una ruta que pide la contraseña con un permiso de un solo uso ya pregunta: su ventana nombra la operación
 * y sus datos (`verify:step-up-coverage`). Una con permiso reutilizable no pregunta cada vez, así que
 * necesita además su sitio en el catálogo.
 *
 * ## El trinquete
 *
 * `consequences.baseline.json` lista las rutas que quedan por declarar, con su motivo. Solo puede acortarse.
 *
 * ## Cómo se arregla un fallo
 *
 * Se declara la acción en el catálogo con su nivel, se escriben sus textos en
 * `libs/shared/locales/src/base/consequences.json`, y la pantalla usa `ConsequencesService`: `ask('id', …)`
 * o `undoable('id', …)`. Si de verdad no necesita aviso, va en `NO_WARNING_NEEDED` con el porqué.
 *
 * `npm run verify:consequences -- --report` lista cada ruta con su nivel y quién la llama, sin fallar.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readApiRoutes, walkFiles } from './support/api-routes.mjs';
import { openClient } from './support/client-program.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(HERE, '..', '..');
const ts = createRequire(join(ROOT, 'package.json'))('typescript');
const REPORT = process.argv.includes('--report');
const APPS = ['apps/core/client-web', 'apps/pos'];
const CONTRACT = 'libs/shared/types/src/lib/contracts/consequences.contract.ts';
const STEP_UP_TABLE = 'apps/core/client-web/src/app/core/services/step-up-actions.ts';
const TEXTS = 'libs/shared/locales/src/base/consequences.json';
const LANGUAGES = ['es', 'en', 'pt'];
/** Un control que deja de ver llamadas da verde sin mirar nada: por debajo de esto, falla. */
const MINIMUM_CALLS = 350;

/** La única de las aplicaciones que da por informada a una persona; la otra es el botón de `ui-consent`. */
const SURFACES = new Set(['apps/core/client-web/src/app/core/consequences/consequences.service.ts']);
/** Un botón que dice esto no dice qué hace. */
const NAMELESS = /^(aceptar|ok|sí|si|continuar|confirmar|accept|yes|continue|confirm|aceitar|sim|confirm[ae]r?)$/i;

const text = (file) => readFileSync(join(ROOT, file), 'utf8');
const baseline = JSON.parse(readFileSync(join(HERE, 'consequences.baseline.json'), 'utf8')).pendientes;

const compiled = ts.transpileModule(text(CONTRACT), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { CONSEQUENCES, NO_WARNING_NEEDED } = await import(`data:text/javascript,${encodeURIComponent(compiled.outputText)}`);

/** `DELETE /roles/:id` y `DELETE roles/:roleId` son la misma ruta. */
const shape = (route) => {
  const [verb, path] = route.split(' ');
  return `${verb} ${path.split('/').filter(Boolean).map((s) => (s.startsWith(':') ? ':' : s)).join('/')}`;
};

const { endpoints, matchEndpoint } = readApiRoutes(ROOT, ts);
const routeOf = (e) => `${e.verb} ${e.path.replace(/^\//, '')}`;
const served = new Set(endpoints.map((e) => shape(routeOf(e))));
const collections = new Set(endpoints.filter((e) => e.verb !== 'POST').map((e) => shape(routeOf(e)).split(' ')[1]));

/** Actúa, en vez de guardar lo que la persona acaba de escribir en un formulario. */
function acts({ verb, path }) {
  const clean = shape(`${verb} ${path}`).split(' ')[1];
  const parts = clean.split('/');
  if (verb === 'DELETE') return true;
  if (verb === 'POST') return parts.at(-1) === ':' || !(collections.has(clean) || collections.has(`${clean}/:`));
  if (verb === 'PATCH') return parts.at(-2) === ':' && !served.has(`GET ${clean}`);
  return false;
}

// ── Quién llama a cada ruta que actúa ───────────────────────────────────────────────────────────

const problems = [];
let seen = 0;
/** forma de la ruta → { ruta, llamadas: [{ donde, metodo, consent }] } */
const called = new Map();

for (const app of APPS) {
  const client = openClient(ROOT, ts, app);
  for (const call of client.httpCalls()) {
    seen += 1;
    for (const url of call.urls)
      for (const endpoint of matchEndpoint(call.verb, url)) {
        const route = routeOf(endpoint);
        const known = called.get(shape(route)) ?? { route, endpoint, calls: new Map() };
        known.calls.set(`${call.file}:${call.line}`, { method: call.method, consents: consentsOf(client, call.node) });
        called.set(shape(route), known);
      }
  }
}

/** Los `Consent<'…'>` que recibe la función que hace la llamada. */
function consentsOf({ checker }, node) {
  const out = new Set();
  for (let fn = node.parent; fn; fn = fn.parent) {
    if (!ts.isFunctionLike(fn)) continue;
    for (const parameter of fn.parameters) {
      const type = checker.getTypeAtLocation(parameter);
      for (const part of type.isUnion() ? type.types : [type]) {
        if (part.symbol?.name !== 'Consent') continue;
        for (const argument of checker.getTypeArguments(part))
          for (const id of argument.isUnion() ? argument.types : [argument]) if (id.isStringLiteral()) out.add(id.value);
      }
    }
  }
  return out;
}

// ── El nivel de cada una ────────────────────────────────────────────────────────────────────────

/** Pide la contraseña cada vez: el permiso se gasta al usarlo. */
const singleUse = new Set(
  [...text('libs/shared/types/src/lib/contracts/step-up-scope.contract.ts').match(/SINGLE_USE_SCOPES[^[]*\[([^\]]*)\]/)[1].matchAll(/StepUpScope\.(\w+)/g)].map(
    ([, scope]) => scope,
  ),
);
const password = new Map(
  [...text(STEP_UP_TABLE).matchAll(/route: '([^']+)', scope: StepUpScope\.(\w+)/g)].map(([, route, scope]) => [shape(route), singleUse.has(scope)]),
);

const declared = new Map();
for (const [id, entry] of Object.entries(CONSEQUENCES)) declared.set(shape(entry.route), [...(declared.get(shape(entry.route)) ?? []), id]);
const excused = new Map(NO_WARNING_NEEDED.flatMap(({ why, routes }) => routes.map((route) => [shape(route), why])));
const pending = new Map(baseline.map((p) => [shape(p.ruta), p]));

function levelOf(key) {
  const ids = declared.get(key);
  if (ids) return `${CONSEQUENCES[ids[0]].level}${password.has(key) ? ' + contraseña' : ''}`;
  if (excused.has(key)) return 'sin aviso';
  if (password.get(key)) return 'contraseña';
  return pending.has(key) ? 'pendiente' : null;
}

if (REPORT) {
  for (const [key, { route, endpoint, calls }] of [...called].sort()) {
    if (acts(endpoint) || declared.has(key)) console.log(`${(levelOf(key) ?? 'SIN DECLARAR').padEnd(18)} ${route}\n${' '.repeat(19)}${[...calls.keys()].join('  ')}`);
  }
  process.exit(0);
}

for (const [key, { route, endpoint, calls }] of called) {
  const where = [...calls.keys()].join(', ');
  if (!levelOf(key) && acts(endpoint)) problems.push(`${route}: nadie declaró su nivel de aviso (la llama ${where})`);
  for (const [place, { method, consents }] of calls) {
    const ids = declared.get(key) ?? [];
    if (ids.length && !ids.some((id) => consents.has(id))) problems.push(`${place}: ${method}() llama a ${route} sin recibir un Consent<'${ids.join("' | '")}'>`);
  }
}

for (const [id, { route, undoneBy }] of Object.entries(CONSEQUENCES)) {
  if (!served.has(shape(route))) problems.push(`${id}: la API no tiene «${route}»`);
  else if (!called.has(shape(route))) problems.push(`${id}: ninguna aplicación llama a «${route}»`);
  if (undoneBy && !served.has(shape(undoneBy))) problems.push(`${id}: su «Deshacer» llama a «${undoneBy}», que la API no tiene`);
}
for (const { why, routes } of NO_WARNING_NEEDED) {
  if (!why?.trim()) problems.push(`NO_WARNING_NEEDED: ${routes.join(', ')} no dice por qué`);
  for (const route of routes) {
    if (!called.has(shape(route))) problems.push(`NO_WARNING_NEEDED: ninguna aplicación llama a «${route}»`);
    if (declared.has(shape(route))) problems.push(`NO_WARNING_NEEDED: «${route}» ya tiene un nivel en CONSEQUENCES`);
  }
}
for (const { ruta, motivo } of baseline) {
  if (!motivo?.trim()) problems.push(`consequences.baseline.json: ${ruta} no dice por qué`);
  if (!called.has(shape(ruta)) || declared.has(shape(ruta)) || excused.has(shape(ruta)))
    problems.push(`consequences.baseline.json: ${ruta} ya está resuelta; quítala de la lista`);
}

// ── Solo quien pregunta da el consentimiento ────────────────────────────────────────────────────

for (const app of APPS)
  for (const full of walkFiles(join(ROOT, app, 'src'))) {
    if (!full.endsWith('.ts') || full.endsWith('.spec.ts')) continue;
    const file = relative(ROOT, full).replaceAll('\\', '/');
    if (SURFACES.has(file) || file.includes('/src/testing/')) continue;
    readFileSync(full, 'utf8')
      .split('\n')
      .forEach((line, index) => {
        if (/\bconsentGiven\b|\bas\s+(?:unknown\s+as\s+)?Consent\b/.test(line)) problems.push(`${file}:${index + 1}: fabrica un consentimiento sin preguntar`);
      });
  }

// ── Lo que dice cada ventana ────────────────────────────────────────────────────────────────────

const texts = JSON.parse(text(TEXTS));
const holes = (value) => new Set([...(value ?? '').matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map(([, name]) => name));
for (const [id, entry] of Object.entries(CONSEQUENCES)) {
  if (entry.window) continue;
  const messages = entry.level === 'undo' ? ['done'] : ['message', ...(entry.variants ?? []).map((v) => `message_${v}`)];
  const leaves = entry.level === 'undo' ? ['done', 'undone'] : ['title', ...messages, 'confirm', ...(entry.reason === undefined ? [] : ['reason'])];
  for (const language of LANGUAGES) {
    const named = new Set();
    for (const leaf of leaves) {
      const value = texts[`consequences.${id}.${leaf}`]?.[language];
      if (!value?.trim()) {
        problems.push(`consequences.${id}.${leaf} no tiene texto en ${language}`);
        continue;
      }
      if (leaf === 'confirm' && NAMELESS.test(value.trim())) problems.push(`consequences.${id}.confirm (${language}) dice «${value}»: el botón tiene que nombrar la acción`);
      for (const name of holes(value)) {
        named.add(name);
        if (!entry.shows.includes(name)) problems.push(`consequences.${id}.${leaf} (${language}) usa {{${name}}} y el catálogo no lo declara`);
      }
    }
    for (const name of entry.shows) if (!named.has(name)) problems.push(`consequences.${id} (${language}) declara «${name}» y ningún texto lo dice`);
  }
}

if (seen < MINIMUM_CALLS) problems.push(`el control solo vio ${seen} llamadas a la API (se esperaban al menos ${MINIMUM_CALLS}); algo cambió en cómo se escriben`);

const counts = {};
for (const [key, { endpoint }] of called) if (acts(endpoint) || declared.has(key)) counts[levelOf(key)] = (counts[levelOf(key)] ?? 0) + 1;
console.log(`consequences: ${seen} llamadas a la API; rutas que actúan: ${Object.entries(counts).map(([level, n]) => `${n} ${level}`).join(', ')}.`);
if (problems.length) {
  console.error(`\n${problems.length} problemas:`);
  for (const problem of new Set(problems)) console.error(`  ${problem}`);
  console.error('\nCómo se arregla: cabecera de tools/verify/consequences.mjs.');
  process.exit(1);
}
console.log('consequences: OK');
