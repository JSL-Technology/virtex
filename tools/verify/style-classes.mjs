/**
 * Las clases de una plantilla y las de sus hojas de estilos dicen lo mismo.
 *
 * ## Qué impide
 *
 * Una clase que nadie define no falla: la pantalla sale, sin su margen, su tabla o su color. Había 161
 * en 157 plantillas —la ficha de una factura de proveedor sin márgenes, tres pantallas de Compras con
 * el rótulo pegado al campo de arriba, seis tablas con la letra del navegador—, porque el vocabulario
 * común eran mixins que cada página tenía que acordarse de incluir (auditoría V-16). Y al revés: 320
 * reglas que ya no usaba nadie escondían cuál era la que mandaba.
 *
 *  1. Toda clase que una plantilla escribe la define una hoja que llega a ella: la suya, la global de
 *     su aplicación, la de una biblioteca, o un `::ng-deep` ajeno. Y que la define **ahí**: si la única
 *     regla pide otra clase alrededor (`.barra > .field`), esa otra tiene que estar en la plantilla o en
 *     la de un componente que ella use o que la use.
 *  2. Toda clase que un componente escribe en su hoja la usa alguna plantilla que carga esa hoja.
 *  3. El nombre a secas de una clase del vocabulario es del vocabulario. Un componente puede ajustarla
 *     dentro de algo suyo (`.barra .icon-button`), pero no volver a definirla: cuarenta hojas tenían
 *     su propia `.card`, su `.field` o su `.primary-button`, y por eso el mismo botón medía distinto
 *     de una pantalla a otra.
 *
 * Lee `class`, `[class.x]`, `[class]`, `[ngClass]` y las clases del anfitrión (`host`). De una clase
 * compuesta (`'tag--' + estado`) comprueba que alguna empiece así.
 *
 *   npm run verify:style-classes
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { COMPONENT_ROOTS, ROOT, childrenOf, componentsOf, ng, parse, sources } from './support/angular-templates.mjs';

const sass = createRequire(path.join(ROOT, 'package.json'))('sass');
const APPS = { 'client-web': 'apps/core/client-web', pos: 'apps/pos' };

/** Lo que dibuja una biblioteca por su cuenta y nuestras plantillas nombran. */
const LIBRARIES = [
  'dockview/dist/styles/dockview.css', '@angular/cdk/overlay-prebuilt.css',
  'handsontable/styles/handsontable.min.css', 'handsontable/styles/ht-theme-main.min.css',
];

/** Las clases que una biblioteca pone en el elemento: la hoja las nombra y la plantilla no. */
const PUT_BY_A_LIBRARY = /^(ng-|cdk-|dv-|ht_|f-)/;

const compilerOptions = {
  loadPaths: Object.values(APPS).map((app) => path.join(ROOT, app, 'src')),
  logger: sass.Logger.silent,
};
const classesIn = (selectors) => [...selectors.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1]);

/** Un texto partido por las comas que no están entre paréntesis. */
function* alternatives(text) {
  let depth = 0, from = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(' || text[i] === '[') depth++;
    else if (text[i] === ')' || text[i] === ']') depth--;
    else if (text[i] === ',' && depth === 0) { yield text.slice(from, i); from = i + 1; }
  }
  yield text.slice(from);
}
/** Lo que un selector pide sí o sí: fuera los paréntesis de `:not()`, `:is()`, `:where()` y `:has()`. */
function required(selector) {
  let text = selector;
  for (let before = ''; before !== text; ) { before = text; text = text.replace(/:(?:not|is|where|has|host-context|host)\([^()]*\)/g, ' '); }
  return classesIn(text);
}

/** Lo que define una hoja: de cada clase, las otras que hacen falta para que su regla se aplique. */
class Definitions {
  #needs = new Map();

  add(selectors) {
    for (const group of selectors.split(/[{}]/)) {
      if (!group.includes('.') || group.trimStart().startsWith('@')) continue;
      for (const selector of alternatives(group)) {
        const all = required(selector);
        for (const name of classesIn(selector)) this.#needs.set(name, [...(this.#needs.get(name) ?? []), all.filter((one) => one !== name)]);
      }
    }
    return this;
  }

  /** ¿Se define ella sola, sin pedir otra alrededor? */
  owns(name) { return (this.#needs.get(name) ?? []).some((needs) => needs.length === 0); }

  /** Las que esta hoja define ellas solas. */
  *owned() { for (const name of this.#needs.keys()) if (this.owns(name)) yield name; }

  /** ¿Hay una regla de esa clase —o de una que empiece así— que se cumpla con lo que hay alrededor? */
  draws({ name, prefix }, around) {
    const candidates = name ? [name] : [...this.#needs.keys()].filter((one) => one.startsWith(prefix));
    return candidates.some((one) => (this.#needs.get(one) ?? []).some((needs) => needs.every((other) => around(other))));
  }
}
/** Los selectores de una hoja compilada, sin comentarios ni declaraciones. */
const selectorsOf = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@(?:charset|import)[^;]*;/g, '').replace(/\{[^{}]*\}/g, ' {} ');

const compiled = new Map();
function sheet(style) {
  const inline = style.where.endsWith('.ts');
  const key = inline ? `${style.where}|${style.text}` : style.where;
  if (!compiled.has(key)) {
    const css = style.where.endsWith('.scss') ? sass.compile(style.where, compilerOptions).css
      : inline ? sass.compileString(style.text, { ...compilerOptions, url: pathToFileURL(style.where) }).css
      : style.text;
    compiled.set(key, selectorsOf(css));
  }
  return compiled.get(key);
}

/** Lo que define la hoja global de una aplicación; `vocabulary`, sin lo que traen las bibliotecas. */
const globalSheet = (dir) => selectorsOf(sass.compile(path.join(ROOT, dir, 'src/styles.scss'), compilerOptions).css);
const globalSheets = Object.entries(APPS).map(([app, dir]) => [app, globalSheet(dir)]);
const vocabulary = Object.fromEntries(globalSheets.map(([app, css]) => [app, new Definitions().add(css)]));
const globals = Object.fromEntries(globalSheets.map(([app, css]) => [app, new Definitions().add(css)]));
for (const file of LIBRARIES) globals['client-web'].add(selectorsOf(fs.readFileSync(path.join(ROOT, 'node_modules', file), 'utf8')));

const components = COMPONENT_ROOTS.flatMap((root) => [...sources(path.join(ROOT, root))].flatMap((file) => [...componentsOf(file)]));

/** Las aplicaciones a las que llega un componente: la suya, o todas si es de una biblioteca. */
const appsOf = (component) => component.file.includes(`${path.sep}apps${path.sep}pos${path.sep}`) ? ['pos']
  : component.file.includes(`${path.sep}libs${path.sep}`) ? Object.keys(APPS) : ['client-web'];

/** Lo que una hoja define fuera de su propio componente. */
const deep = new Definitions();
for (const component of components)
  for (const style of component.styles)
    for (const group of sheet(style).split(/[{}]/)) if (group.includes('::ng-deep')) deep.add([...alternatives(group)].filter((one) => one.includes('::ng-deep')).join(','));

/** Las palabras de una pieza —plantilla y código—: ahí están también las clases que se componen al vuelo. */
const wordsOf = new Map(components.map((component) =>
  [component, new Set(`${component.template?.text ?? ''}\n${fs.readFileSync(component.file, 'utf8')}`.match(/[\w-]+/g))]));
/** Las piezas que usa cada una, y las que la usan: su HTML está alrededor del suyo. */
const neighbours = new Map(components.map((component) => [component, [component]]));
const byTag = new Map(components.filter((one) => /^[\w-]+$/.test(one.selector ?? '')).map((one) => [one.selector, one]));
for (const component of components)
  for (const [, tag] of (component.template?.text ?? '').matchAll(/<([a-z][\w-]*-[\w-]*)/g)) {
    const used = byTag.get(tag);
    if (used && used !== component) { neighbours.get(component).push(used); neighbours.get(used).push(component); }
  }
/** Lo que envuelve a toda pantalla: el marco de la aplicación y lo que pone una biblioteca. */
const FRAME = components.filter((component) => /\/(layout|core\/tabs)\//.test(component.file) || component.selector === 'app-root');

// ── Lo que una plantilla escribe ─────────────────────────────────────────────────────────────────

const words = (text) => text.split(/\s+/).filter(Boolean);

/** Las clases que puede dar una expresión: `{ name }` entera, `{ prefix }` si se completa al vuelo. */
function* fromExpression(ast) {
  if (!ast) return;
  if (ast instanceof ng.ASTWithSource) yield* fromExpression(ast.ast);
  else if (ast instanceof ng.LiteralPrimitive) { if (typeof ast.value === 'string') yield* words(ast.value).map((name) => ({ name })); }
  else if (ast instanceof ng.LiteralArray) for (const one of ast.expressions) yield* fromExpression(one);
  else if (ast instanceof ng.LiteralMap) yield* ast.keys.flatMap((one) => words(one.key)).map((name) => ({ name }));
  else if (ast instanceof ng.Conditional) { yield* fromExpression(ast.trueExp); yield* fromExpression(ast.falseExp); }
  else if (ast instanceof ng.ParenthesizedExpression) yield* fromExpression(ast.expression);
  else if (ast instanceof ng.Interpolation) yield* composed(ast.strings);
  else if (ast instanceof ng.Binary && ['??', '||', '&&'].includes(ast.operation)) { yield* fromExpression(ast.left); yield* fromExpression(ast.right); }
  else if (ast instanceof ng.Binary && ast.operation === '+') {
    const [first] = [...fromExpression(ast.left)];
    if (first) yield { prefix: first.prefix ?? first.name };
  }
}

/** `class="tag tag--{{ kind }}"`: `tag` entera; `tag--`, como principio. */
function* composed(strings) {
  for (const [index, text] of strings.entries()) {
    const list = words(text);
    for (const [at, name] of list.entries()) {
      const completedAfter = at === list.length - 1 && index < strings.length - 1 && !/\s$/.test(text);
      const completedBefore = at === 0 && index > 0 && !/^\s/.test(text);
      if (completedAfter) yield { prefix: name };
      else if (!completedBefore) yield { name };
    }
  }
}

function* writtenOn(node) {
  for (const attribute of node.attributes ?? []) if (attribute.name === 'class') yield* words(attribute.value).map((name) => ({ name }));
  for (const input of node.inputs ?? []) {
    if (input.type === ng.BindingType.Class) yield { name: input.name };
    else if (input.name === 'class' || input.name === 'ngClass') yield* fromExpression(input.value);
  }
}

function* writtenIn(nodes) {
  for (const node of nodes) {
    for (const use of writtenOn(node)) yield { ...use, line: node.sourceSpan.start.line };
    yield* writtenIn(childrenOf(node));
  }
}

const undefinedUses = [];
for (const component of components) {
  const own = new Definitions();
  for (const style of component.styles) own.add(sheet(style));
  const around = (name) => PUT_BY_A_LIBRARY.test(name) || [...neighbours.get(component), ...FRAME].some((one) => wordsOf.get(one).has(name));
  const apps = appsOf(component);
  const drawn = (use) => own.draws(use, around) || deep.draws(use, around) || apps.every((app) => globals[app].draws(use, around));
  const report = (use, where, line) => { if (!drawn(use)) undefinedUses.push(`${path.relative(ROOT, where)}:${line}  ${use.name ?? `${use.prefix}…`}`); };
  if (component.template) for (const use of writtenIn(parse(component.template))) report(use, component.template.where, component.template.line + use.line + 1);
  for (const name of component.hostClasses) report({ name }, component.file, component.line);
}

// ── Lo que una hoja define y nadie escribe ───────────────────────────────────────────────────────

/** ¿La escribe esta hoja, o le llega de un mixin? `&__lado` es de quien escribe también su bloque. */
function writtenHere(name, source) {
  const token = (text) => new RegExp(`${text.replace(/[.*+?^${}()|[\]\\&]/g, '\\$&')}(?![\\w-])`).test(source);
  if (token(`.${name}`)) return true;
  for (const cut of name.matchAll(/-|_/g))
    if (cut.index > 0 && token(`&${name.slice(cut.index)}`) && writtenHere(name.slice(0, cut.index), source)) return true;
  return false;
}

const loadedBy = new Map();
for (const component of components)
  for (const style of component.styles)
    if (style.where.endsWith('.scss')) loadedBy.set(style.where, [...(loadedBy.get(style.where) ?? []), component]);

const unusedRules = [];
for (const [where, users] of loadedBy) {
  const code = users.map((component) => (component.template?.text ?? '') + fs.readFileSync(component.file, 'utf8')).join('\n');
  if (code.includes('ViewEncapsulation.None')) continue;
  const written = new Set(code.match(/[\w-]+/g));
  const prefixes = [...written].filter((word) => /[\w]-+$/.test(word));
  const source = fs.readFileSync(where, 'utf8').replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*$/gm, '');
  // Lo de `:host-context()` es de quien la envuelve: aquí solo se pregunta por ello.
  const own = new Set(classesIn(sheet({ where }).replace(/::ng-deep[^{]*|:host-context\([^()]*\)/g, '')));
  for (const name of own)
    if (!written.has(name) && !PUT_BY_A_LIBRARY.test(name) && !prefixes.some((prefix) => name.startsWith(prefix)) && writtenHere(name, source))
      unusedRules.push(`${path.relative(ROOT, where)}  .${name}`);
}

// ── Lo que una hoja vuelve a definir ─────────────────────────────────────────────────────────────

const redefined = new Set();
for (const component of components) {
  const apps = appsOf(component);
  for (const style of component.styles) {
    const own = new Definitions().add(sheet(style).replace(/::ng-deep[^{]*/g, ''));
    for (const name of own.owned())
      if (!PUT_BY_A_LIBRARY.test(name) && apps.some((app) => vocabulary[app].owns(name))) redefined.add(`${path.relative(ROOT, style.where)}  .${name}`);
  }
}

const list = (title, found) => {
  if (!found.length) return;
  console.error(`\n${title} (${found.length}):`);
  for (const one of found.sort()) console.error(`  · ${one}`);
};
list('Clases que ninguna hoja define', undefinedUses);
list('Reglas que ninguna plantilla usa', unusedRules);
list('Clases del vocabulario que un componente vuelve a definir', [...redefined]);
if (undefinedUses.length || unusedRules.length || redefined.size) {
  console.error('\nUsa el vocabulario común (`assets/styles/_list-page`, `_form-page`, `_document-page`) o define en la hoja del componente una clase con nombre propio.');
  process.exit(1);
}
console.log(`Clases: ${components.length} componentes; toda clase escrita tiene su regla, toda regla quien la use y ninguna hoja vuelve a definir el vocabulario.`);
