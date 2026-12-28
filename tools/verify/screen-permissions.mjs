#!/usr/bin/env node
/**
 * Ninguna pantalla ofrece lo que la API va a rechazar (auditoría de diciembre de 2026, hallazgo V-06).
 *
 * ## Qué comprueba
 *
 * Cruza cada acción que el cliente ofrece —botón, enlace, formulario, opción de menú, barra de un
 * documento— con el `@HasPermission` de la ruta de la API a la que llega y con el permiso de la pantalla
 * desde la que se ofrece. Falla si:
 *
 * 1. una acción se ofrece a quien puede abrir la pantalla y no puede hacerla (`sin-permiso`); cuenta
 *    también un «Nuevo» que cae en la ruta de un registro, que se abre para mirar, y un enlace a otra
 *    aplicación de la casa (la caja), que es un `href` y no una ruta;
 * 2. una protección pide un permiso distinto del que exige la API (`otro-permiso`): esconde la acción a
 *    quien sí puede, o se la enseña a quien no;
 * 3. una acción declarada como dato (`permission` en un menú o en un `*.actions.ts`) no pide lo que
 *    exige la API (`dato-con-otro-permiso`);
 * 4. un atributo de permiso (`appRequires`, `appEditOnly`…) está en una plantilla cuyo componente no
 *    importa su directiva (`atributo-sin-efecto`): Angular lo deja pasar en silencio y no protege nada;
 * 5. el cliente llama a una ruta que la API no tiene (`ruta-inexistente`).
 *
 * El análisis está en `support/screen-actions.mjs`, que explica cómo sigue el código y qué reconoce como
 * protección.
 *
 * ## Cómo falla (el trinquete)
 *
 * `screen-permissions.baseline.json` lista, una por una y con su motivo, las que quedan por resolver. Una
 * acción que no esté en la lista hace fallar el build; una que esté y ya no exista, también: la lista solo
 * puede acortarse, y siempre dice la verdad. Se identifica por archivo y llamada, no por línea, para que
 * mover código no cambie nada.
 *
 * ## Cómo se arregla un fallo
 *
 * - Si la pantalla entera se abre para mirar y se cambia con otro permiso: `editPermission` en su ruta del
 *   manifiesto, y `appEditOnly` o `fieldset[appEditLock]` en lo que la cambia.
 * - Si es una acción suelta con su propio permiso: `*appHasPermission`, o `permission` en su `MenuItem`.
 * - Si es un enlace a otra pantalla: `appCanOpen`, `appRecordLink` o `appRequires`.
 *
 * `npm run verify:screen-permissions -- --report` lo lista todo con archivo y línea, sin fallar.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readClientScreens } from './support/client-screens.mjs';
import { analyseScreenActions } from './support/screen-actions.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(HERE, '..', '..');
const BASELINE = JSON.parse(readFileSync(join(HERE, 'screen-permissions.baseline.json'), 'utf8'));
const REPORT = process.argv.includes('--report');

/** Un control que deja de ver pantallas da verde sin mirar nada: por debajo de esto, falla. */
const MINIMUM = { pantallas_y_secciones_analizadas: 180, acciones_que_exigen_permiso: 400, llamadas_http_del_cliente_evaluadas: 650 };

const found = await analyseScreenActions(ROOT, readClientScreens(ROOT));
const short = (file) => file.replace('apps/core/client-web/src/app/', '');
const entry = (tipo, archivo, linea, que, detalle) => ({ tipo, archivo: short(archivo), linea, que, detalle });

const all = [
  ...found.hallazgos.map((f) =>
    entry('sin-permiso', f.archivo, f.linea, f.llamada, `«${f.etiqueta || f.elemento}» en ${f.ruta} (se abre con ${f.permiso_pantalla}) pide ${f.necesita.join(' o ')}`),
  ),
  ...found.guardas_distintas.map((f) =>
    entry('otro-permiso', f.archivo, f.linea, f.llamada, `«${f.etiqueta || f.elemento}» se protege con ${f.guarda.join(' + ')} y la API pide ${f.necesita.join(' o ')}`),
  ),
  ...found.menus_con_otro_permiso.map((a) =>
    entry('dato-con-otro-permiso', a.archivo, a.linea, a.id || a.clave, `«${a.etiqueta}» declara ${a.permiso ?? 'ningún permiso'} y la API pide ${a.necesita.join(' + ')}`),
  ),
  ...found.atributos_sin_directiva.map((a) =>
    entry('atributo-sin-efecto', a.archivo, a.linea, a.atributo, `el componente no importa ${a.directiva}: el atributo no protege nada`),
  ),
  ...found.llamadas_sin_ruta.map((c) => {
    const [file, line] = c.donde.split(':');
    return entry('ruta-inexistente', file, Number(line), c.llamada, `${c.metodo}() llama a una ruta que la API no tiene`);
  }),
];

const key = (e) => `${e.tipo}|${e.archivo}|${e.que}`;
const accepted = new Map(BASELINE.pendientes.map((p) => [key(p), p]));
const present = new Set(all.map(key));
const fresh = all.filter((e) => !accepted.has(key(e)));
const stale = BASELINE.pendientes.filter((p) => !present.has(key(p)));
const blind = Object.entries(MINIMUM).filter(([name, least]) => !(found.resumen[name] >= least));

const line = (e) => `  ${e.archivo}:${e.linea}  [${e.tipo}] ${e.que}\n      ${e.detalle}`;
if (REPORT) {
  for (const e of all) console.log(line(e) + (accepted.has(key(e)) ? `\n      pendiente: ${accepted.get(key(e)).motivo}` : ''));
  console.log(JSON.stringify(found.resumen, null, 1));
  process.exit(0);
}

const { resumen } = found;
console.log(
  `screen-permissions: ${resumen.pantallas_y_secciones_analizadas} pantallas, ${resumen.acciones_que_exigen_permiso} acciones de plantilla y ` +
    `${resumen.acciones_de_menu_contextual_que_exigen_permiso} de menú con permiso, ${resumen.llamadas_http_del_cliente_evaluadas} llamadas a la API; ` +
    `${accepted.size} pendientes declaradas.`,
);
if (blind.length) {
  console.error('\nEl control casi no ha visto nada; algo cambió en cómo se declaran las pantallas o la API:');
  for (const [name, least] of blind) console.error(`  ${name}: ${found.resumen[name]} (se esperaban al menos ${least})`);
}
if (fresh.length) {
  console.error(`\n${fresh.length} acciones se ofrecen a quien la API va a rechazar, o se protegen con otro permiso:`);
  for (const e of fresh) console.error(line(e));
  console.error('\nCómo se arregla: cabecera de tools/verify/screen-permissions.mjs.');
}
if (stale.length) {
  console.error('\nYa están resueltas: quítalas de tools/verify/screen-permissions.baseline.json.');
  for (const p of stale) console.error(`  ${p.archivo}  [${p.tipo}] ${p.que}`);
}
if (blind.length || fresh.length || stale.length) process.exit(1);
console.log('screen-permissions: OK');
