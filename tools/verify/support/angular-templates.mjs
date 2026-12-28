/**
 * Los componentes de Angular del repositorio —cliente, caja y piezas comunes— como los leen los
 * verificadores: su selector, su plantilla y sus estilos, sean de archivo o escritos en el componente.
 *
 * Lee el código con los compiladores de TypeScript y de Angular; no lo ejecuta.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const ng = await import(pathToFileURL(path.join(ROOT, 'node_modules/@angular/compiler/fesm2022/compiler.mjs')).href);
export const COMPONENT_ROOTS = ['apps/core/client-web/src/app', 'apps/pos/src/app', 'libs/shared'];

/** Los archivos de código, sin pruebas ni dobles. */
export function* sources(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!/node_modules|dist|testing/.test(entry.name)) yield* sources(full);
    } else if (/\.ts$/.test(entry.name) && !/\.(spec|stories|d)\.ts$/.test(entry.name)) yield full;
  }
}

/**
 * Los componentes de un archivo:
 * `{ file, line, selector, template: { text, where, line }, styles: [{ text, where }], hostClasses }`.
 * La `line` de la plantilla es la de `where` en la que empieza.
 */
export function* componentsOf(file) {
  const text = fs.readFileSync(file, 'utf8');
  if (!text.includes('@Component')) return;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const read = (relative) => {
    const where = path.resolve(path.dirname(file), relative);
    return fs.existsSync(where) ? { text: fs.readFileSync(where, 'utf8'), where } : null;
  };
  const texts = (node) => (ts.isArrayLiteralExpression(node) ? node.elements : [node]).filter(ts.isStringLiteralLike).map((one) => one.text);
  const found = [];
  (function visit(node) {
    if (ts.isDecorator(node) && ts.isCallExpression(node.expression) && node.expression.expression.getText(sf) === 'Component') {
      const component = { file, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, selector: null, template: null, styles: [], hostClasses: [] };
      for (const p of node.expression.arguments[0]?.properties ?? []) {
        if (!ts.isPropertyAssignment(p)) continue;
        const name = p.name.getText(sf);
        if (name === 'selector' && ts.isStringLiteralLike(p.initializer)) component.selector = p.initializer.text;
        if (name === 'template' && ts.isStringLiteralLike(p.initializer))
          component.template = { text: p.initializer.text, where: file, line: sf.getLineAndCharacterOfPosition(p.initializer.getStart(sf)).line };
        if (name === 'templateUrl' && ts.isStringLiteralLike(p.initializer)) {
          const html = read(p.initializer.text);
          if (html) component.template = { ...html, line: 0 };
        }
        if (name === 'host' && ts.isObjectLiteralExpression(p.initializer))
          for (const one of p.initializer.properties.filter(ts.isPropertyAssignment)) {
            const key = ts.isStringLiteralLike(one.name) ? one.name.text : one.name.getText(sf);
            if (key === 'class' && ts.isStringLiteralLike(one.initializer)) component.hostClasses.push(...one.initializer.text.split(/\s+/).filter(Boolean));
            else if (key.startsWith('[class.')) component.hostClasses.push(key.slice('[class.'.length, -1));
          }
        if (name === 'styleUrl' || name === 'styleUrls') component.styles.push(...texts(p.initializer).map(read).filter(Boolean));
        if (name === 'styles') component.styles.push(...texts(p.initializer).map((one) => ({ text: one, where: file })));
      }
      found.push(component);
    }
    ts.forEachChild(node, visit);
  })(sf);
  yield* found;
}

/** Los nodos de una plantilla. Una que no se entiende es un error, no una lista vacía. */
export function parse({ text, where }) {
  const { nodes, errors } = ng.parseTemplate(text, where, { preserveWhitespaces: false });
  if (errors?.length) throw new Error(`${where}: ${errors[0].msg}`);
  return nodes;
}

/** Lo que cuelga de un nodo, ramas de `@if`, `@switch` y `@for` incluidas. */
export const childrenOf = (n) => [
  ...(n.children ?? []), ...(n.branches ?? []), ...(n.cases ?? []), ...(n.groups ?? []),
  ...[n.empty, n.placeholder, n.loading, n.error].filter(Boolean),
];
