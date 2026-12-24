#!/usr/bin/env node
/**
 * Todo control tiene un nombre que se puede leer en voz alta (WCAG 4.1.2 y 1.3.1).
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
 *     que lo envuelva o lo señale con `for`, `aria-label` o `aria-labelledby`.
 *
 * Lo que no se puede saber leyendo (contenido proyectado, texto que pone una directiva) no se cuenta.
 * El navegador lo comprueba de verdad en `verify:screens`; este control dice el archivo y la línea.
 *
 *     node tools/verify/accessible-names.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ng = await import(pathToFileURL(path.join(ROOT, 'node_modules/@angular/compiler/fesm2022/compiler.mjs')).href);
const ROOTS = ['apps/core/client-web/src/app', 'apps/pos/src/app', 'libs/shared'];

const NAMING = new Set(['aria-label', 'aria-labelledby', 'title', 'ariaLabel', 'ariaLabelKey', 'labelKey', 'label', 'nameKey']);
const FIELDS = new Set(['input', 'select', 'textarea']);
/** Entradas que no se rellenan o que ya dicen lo que son. */
const NOT_A_FIELD = new Set(['hidden', 'submit', 'button', 'reset', 'image']);
const TEXTLESS = /^(lucide-icon|lucide-angular|svg|img|i|vx-spinner|:svg:)/;

function* sources(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!/node_modules|dist|testing/.test(entry.name)) yield* sources(full);
    } else if (/\.ts$/.test(entry.name) && !/\.(spec|stories|d)\.ts$/.test(entry.name)) yield full;
  }
}

/** Las plantillas de un componente: [texto, archivo, línea donde empieza]. */
function* templatesOf(file) {
  const text = fs.readFileSync(file, 'utf8');
  if (!text.includes('@Component')) return;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found = [];
  (function visit(node) {
    if (ts.isDecorator(node) && ts.isCallExpression(node.expression) && node.expression.expression.getText(sf) === 'Component')
      for (const p of node.expression.arguments[0]?.properties ?? []) {
        if (!ts.isPropertyAssignment(p)) continue;
        if (p.name.getText(sf) === 'template' && ts.isStringLiteralLike(p.initializer))
          found.push([p.initializer.text, file, sf.getLineAndCharacterOfPosition(p.initializer.getStart(sf)).line]);
        if (p.name.getText(sf) === 'templateUrl' && ts.isStringLiteralLike(p.initializer)) {
          const html = path.resolve(path.dirname(file), p.initializer.text);
          if (fs.existsSync(html)) found.push([fs.readFileSync(html, 'utf8'), html, 0]);
        }
      }
    ts.forEachChild(node, visit);
  })(sf);
  yield* found;
}

const childrenOf = (n) => [
  ...(n.children ?? []), ...(n.branches ?? []), ...(n.cases ?? []), ...(n.groups ?? []),
  ...[n.empty, n.placeholder, n.loading, n.error].filter(Boolean),
];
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

const problems = [];
let controls = 0;
const seen = new Set();

for (const root of ROOTS)
  for (const file of sources(path.join(ROOT, root)))
    for (const [html, where, offset] of templatesOf(file)) {
      if (seen.has(where + offset)) continue;
      seen.add(where + offset);
      const { nodes, errors } = ng.parseTemplate(html, where, { preserveWhitespaces: false });
      if (errors?.length) throw new Error(`${where}: ${errors[0].msg}`);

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
  console.error(`${problems.length} control(es) sin nombre para un lector de pantalla:\n`);
  for (const p of problems.sort()) console.error(`  ${p}`);
  console.error('\nPonle al botón un [attr.aria-label] traducido, y al campo una <label for> o un [attr.aria-label].');
  process.exit(1);
}
console.log(`nombres accesibles: ${controls} controles, todos con nombre`);
