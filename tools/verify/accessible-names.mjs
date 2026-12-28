#!/usr/bin/env node
/**
 * Todo control tiene un nombre que se puede leer en voz alta (WCAG 4.1.2 y 1.3.1), y todo lo que se
 * abre con un clic se abre también con el teclado (WCAG 2.1.1).
 *
 * Un botón que solo es un dibujo se ve, se pulsa y pasa todas las pruebas, y un lector de pantalla
 * dice «botón». Once salían así en Usuarios (auditoría V-15). Y un campo que solo tiene un texto de
 * ejemplo pierde el nombre en cuanto se escribe en él.
 *
 * Lee cada plantilla con el compilador de Angular —las de archivo y las escritas en el componente—
 * del cliente, la caja y las piezas comunes, y exige:
 *   · en cada <button>, enlace y elemento con papel de botón: texto, `aria-label`, `aria-labelledby`,
 *     `title` o una imagen con `alt`;
 *   · en cada <input>, <select> y <textarea>, y en los campos de la casa (`vx-select`…): una <label>
 *     que lo envuelva o lo señale con `for`, `aria-label` o `aria-labelledby`;
 *   · en cada `(click)` sobre algo que no es un control —una fila, una celda, un <div>—: que reciba
 *     el foco y atienda al teclado, o que dentro lleve un control que haga lo mismo y sobre. La regla
 *     equivalente del linter da por buenas las filas de una tabla, y el detalle de un volante de pago
 *     solo se abría con el ratón.
 *
 * Lo que no se puede saber leyendo (contenido proyectado, texto que pone una directiva) no se cuenta.
 * El navegador lo comprueba de verdad en `verify:screens`; este control dice el archivo y la línea.
 *
 *     node tools/verify/accessible-names.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { COMPONENT_ROOTS as ROOTS, ROOT, childrenOf, componentsOf, ng, parse, sources } from './support/angular-templates.mjs';

const NAMING = new Set(['aria-label', 'aria-labelledby', 'title', 'ariaLabel', 'ariaLabelKey', 'labelKey', 'label', 'nameKey']);
const FIELDS = new Set(['input', 'select', 'textarea']);
/** Entradas que no se rellenan o que ya dicen lo que son. */
const NOT_A_FIELD = new Set(['hidden', 'submit', 'button', 'reset', 'image']);
const TEXTLESS = /^(lucide-icon|lucide-angular|svg|img|i|vx-spinner|:svg:)/;

/** Lo que el navegador ya deja enfocar y pulsar con el teclado. */
const OPERABLE = new Set(['button', 'a', 'input', 'select', 'textarea', 'label', 'summary', 'option']);
/** Un clic que se detiene ahí no hace nada: no es una acción que falte en el teclado. */
const ONLY_STOPS = /^\$event\.(stopPropagation|preventDefault)\(\)$/;

const attr = (n, name) => (n.attributes ?? []).find((a) => a.name === name)?.value;
/** Un nombre escrito, enlazado o puesto por la directiva estructural que envuelve al elemento. */
const isNamed = (n) =>
  [...(n.attributes ?? []), ...(n.inputs ?? [])].some((a) => NAMING.has(a.name) && !(a.value === '' && typeof a.value === 'string'));

/**
 * Los campos de la casa que esperan su nombre de fuera: declaran `ariaLabel` o `inputId`. Los demás
 * (el selector de sucursal, los nombres por idioma) se nombran solos, y su plantilla ya se revisa.
 *
 * El nombre se exige donde se usan. Por eso, dentro de ellos, el control que lleva el `inputId` que
 * les dieron no se cuenta como falta: su <label for> está en la plantilla de quien los pone.
 */
const namedFromOutside = new Set();
/** Los que reciben el identificador de su campo: lo son aunque no estén en un formulario. */
const takesItsId = new Set();
for (const root of ROOTS)
  for (const file of sources(path.join(ROOT, root))) {
    const text = fs.readFileSync(file, 'utf8');
    if (!/(readonly |@Input\([^)]*\) )(ariaLabel|inputId)\b/.test(text) || /readonly labelKey = input/.test(text)) continue;
    for (const [, selector] of text.matchAll(/selector:\s*['"`]([a-z]+-[\w-]+)['"`]/g)) {
      namedFromOutside.add(selector);
      // El que ya envuelve su control en una <label> con texto (`vx-file-input`) se nombra solo.
      if (/readonly inputId = input\b|@Input\([^)]*\) inputId\b/.test(text) && !/<label(?![^>]*\bfor\b)[^>]*>\s*<input/.test(text)) takesItsId.add(selector);
    }
  }
const isHouseField = (n) =>
  takesItsId.has(n.name) || namedFromOutside.has(n.name) && [...(n.attributes ?? []), ...(n.inputs ?? [])].some((a) => ['formControlName', 'formControl', 'ngModel'].includes(a.name));
const namedByItsUser = (id) => /^(this\.)?inputId(\(\))?( \|\| .*)?$/.test(id ?? '');

/** ¿Lee algo quien no ve? `null` si no se puede saber: contenido proyectado o que pone otra pieza. */
function speaks(n) {
  // Una letra o un número: «×» se ve como cerrar y se lee «signo de multiplicación».
  if (n instanceof ng.TmplAstText) return /[\p{L}\p{N}]/u.test(n.value);
  if (n instanceof ng.TmplAstBoundText) return true;
  if (n instanceof ng.TmplAstContent || (n.name ?? n.tagName) === 'ng-container' && (n.inputs ?? []).some((i) => i.name === 'ngTemplateOutlet')) return null;
  if (attr(n, 'aria-hidden') === 'true') return false;
  if (n instanceof ng.TmplAstElement) {
    if (isNamed(n) || attr(n, 'alt') || (n.inputs ?? []).some((i) => ['alt', 'innerHTML', 'innerText', 'textContent'].includes(i.name))) return true;
    if (TEXTLESS.test(n.name)) return false;
    // Otra pieza de la casa: si no sabemos que es un dibujo, pinta lo suyo.
    if (n.name.includes('-') && !childrenOf(n).length) return null;
  }
  const said = childrenOf(n).map(speaks);
  return said.includes(true) ? true : said.includes(null) ? null : false;
}

/**
 * Un clic que no le falta al teclado: el que no hace nada, el del velo que hay detrás de un diálogo
 * (`aria-hidden`: se sale con Escape), el de una opción —la maneja con las flechas el campo al que
 * pertenece, WAI-ARIA 1.2— y el de una fila que repite lo que hace un botón de dentro.
 */
const shortcut = (n, does) =>
  ONLY_STOPS.test(does) || attr(n, 'aria-hidden') === 'true' || attr(n, 'role') === 'option' || childrenOf(n).some(function inside(c) {
    return (OPERABLE.has(c.name) && (c.outputs ?? []).some((o) => o.name === 'click' && o.handler.source.includes(does))) || childrenOf(c).some(inside);
  });

const problems = [];
let controls = 0;
const seen = new Set();

for (const root of ROOTS)
  for (const file of sources(path.join(ROOT, root)))
    for (const { template } of componentsOf(file)) {
      if (!template || seen.has(template.where + template.line)) continue;
      const { where, line: offset } = template;
      seen.add(where + offset);
      const nodes = parse(template);

      const labelled = new Set();
      (function collect(list) {
        for (const n of list) {
          if (n instanceof ng.TmplAstElement && n.name === 'label') {
            const target = attr(n, 'for') ?? (n.inputs ?? []).find((i) => ['for', 'htmlFor'].includes(i.name));
            if (target) labelled.add(typeof target === 'string' ? target : target.value.source);
          }
          collect(childrenOf(n));
        }
      })(nodes);

      const report = (n, what) =>
        problems.push(`${path.relative(ROOT, where)}:${n.startSourceSpan.start.line + 1 + offset}  ${what}`);

      (function visit(list, insideLabel) {
        for (const n of list) {
          let inLabel = insideLabel;
          if (n instanceof ng.TmplAstElement) {
            const role = attr(n, 'role');
            const click = (n.outputs ?? []).find((o) => o.name === 'click');
            if (click && !OPERABLE.has(n.name) && !n.name.includes('-') && !shortcut(n, click.handler.source.trim())) {
              const focusable = [...(n.attributes ?? []), ...(n.inputs ?? [])].some((a) => /^tabindex$/i.test(a.name));
              const keys = (n.outputs ?? []).some((o) => /^key(down|up)/.test(o.name));
              if (!focusable || !keys) report(n, `<${n.name} (click)> solo se abre con el ratón`);
            }
            if (attr(n, 'aria-hidden') !== 'true' && attr(n, 'hidden') === undefined) {
              if (n.name === 'button' || n.name === 'a' || role === 'button') {
                controls++;
                if (!isNamed(n) && speaks(n) === false) report(n, `<${n.name}> sin nombre: solo un dibujo`);
              } else if ((FIELDS.has(n.name) && !NOT_A_FIELD.has(attr(n, 'type'))) || isHouseField(n)) {
                controls++;
                const id = ['inputId', 'id'].map((name) => attr(n, name) ?? (n.inputs ?? []).find((i) => i.name === name)?.value.source).find(Boolean);
                if (!isNamed(n) && !insideLabel && !(id && labelled.has(id)) && !namedByItsUser(id)) report(n, `<${n.name}> sin etiqueta`);
              }
            }
            inLabel ||= n.name === 'label';
          }
          visit(childrenOf(n), inLabel);
        }
      })(nodes, false);
    }

if (problems.length) {
  console.error(`${problems.length} control(es) que no todo el mundo puede usar:\n`);
  for (const p of problems.sort()) console.error(`  ${p}`);
  console.error('\nPonle al botón un [attr.aria-label] traducido, y al campo una <label for> o un [attr.aria-label]; y lo que se abre con un clic, que sea un <button>.');
  process.exit(1);
}
console.log(`${controls} controles, todos con nombre, y nada que solo se abra con el ratón`);
