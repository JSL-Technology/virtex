/**
 * Errores que la persona ve como «no hay datos».
 *
 *   node errores_como_vacio.mjs <raíz del repositorio> <salida.json>
 *
 * Recorre el árbol sintáctico del cliente web y busca las dos formas de perder un error de la API:
 *   1. catchError(() => of([] | null | {…} | EMPTY)): el flujo sigue como si la respuesta fuera vacía;
 *   2. subscribe({ error: () => this.x.set([] | null) }): se vacía la lista y no se dice nada.
 * No cuenta los manejadores que, además, avisan (toast, señal de error, registro visible).
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const [root, out] = process.argv.slice(2);
const require = createRequire(path.join(root, 'package.json'));
const ts = require('typescript');
const base = path.join(root, 'apps/core/client-web/src/app');
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.ts$/.test(e.name) && !/\.(spec|stories|mock)\.ts$/.test(e.name))
      files.push(p);
  }
})(base);
const EMPTY =
  /^(\[\]|null|undefined|EMPTY|\{\}|0|''|new Map\(\)|new Set\(\)|false)$/;
const WARN =
  /(toast|snack|notify|notification|alert|error|Error|failed|Failed|console\.|message|Message|denied|fail)/;
const found = [];
const strip = (n) => {
  while (n && (ts.isParenthesizedExpression(n) || ts.isAsExpression(n)))
    n = n.expression;
  return n;
};
const emptyValue = (n) => {
  n = strip(n);
  if (!n) return false;
  if (EMPTY.test(n.getText())) return true;
  if (ts.isObjectLiteralExpression(n))
    return (
      n.properties.length > 0 &&
      n.properties.every(
        (p) => ts.isPropertyAssignment(p) && emptyValue(p.initializer),
      )
    );
  return false;
};
for (const file of files) {
  const src = ts.createSourceFile(
    file,
    fs.readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const rel = path.relative(root, file);
  const line = (n) => src.getLineAndCharacterOfPosition(n.getStart()).line + 1;
  const add = (n, forma) => {
    let c = n;
    while (c && !ts.isClassDeclaration(c)) c = c.parent;
    found.push({
      archivo: rel,
      linea: line(n),
      forma,
      clase: c?.name?.text ?? null,
      componente:
        !!c &&
        (ts.getDecorators(c) ?? []).some((d) =>
          /^@Component/.test(d.getText()),
        ),
      codigo: n.getText().replace(/\s+/g, ' ').slice(0, 160),
    });
  };
  (function visit(n) {
    if (
      ts.isCallExpression(n) &&
      n.expression.getText() === 'catchError' &&
      n.arguments[0] &&
      (ts.isArrowFunction(n.arguments[0]) ||
        ts.isFunctionExpression(n.arguments[0]))
    ) {
      const fn = n.arguments[0];
      let value = null;
      let noisy = false;
      if (ts.isBlock(fn.body)) {
        const ret = fn.body.statements.find(ts.isReturnStatement);
        value = ret?.expression;
        noisy = fn.body.statements.some(
          (s) => !ts.isReturnStatement(s) && WARN.test(s.getText()),
        );
      } else value = fn.body;
      value = strip(value);
      if (value && !noisy) {
        if (value.getText() === 'EMPTY') add(n, 'catchError → EMPTY');
        else if (
          ts.isCallExpression(value) &&
          value.expression.getText() === 'of' &&
          (!value.arguments.length || emptyValue(value.arguments[0]))
        )
          add(n, 'catchError → vacío');
      }
    }
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      n.expression.name.text === 'subscribe' &&
      n.arguments[0] &&
      ts.isObjectLiteralExpression(n.arguments[0])
    ) {
      const err = n.arguments[0].properties.find(
        (p) => p.name?.getText() === 'error',
      );
      const fn = err && ts.isPropertyAssignment(err) ? err.initializer : err;
      if (fn && fn.body) {
        const text = fn.body.getText();
        const sets = [];
        (function find(m) {
          if (
            ts.isCallExpression(m) &&
            ts.isPropertyAccessExpression(m.expression) &&
            m.expression.name.text === 'set' &&
            m.arguments[0] &&
            emptyValue(m.arguments[0])
          )
            sets.push(m);
          ts.forEachChild(m, find);
        })(fn.body);
        const others = text.replace(
          /this\.\w*(loading|busy|saving|Loading|pending)\w*\.set\(false\);?/g,
          '',
        );
        const real = sets.filter(
          (s) => !/(loading|busy|saving|pending)/i.test(s.expression.getText()),
        );
        if (real.length && !WARN.test(others)) add(err, 'error → lista vacía');
        else if (
          /^\{\s*\}$/.test(text) ||
          text === 'undefined' ||
          text === 'void 0'
        )
          add(err, 'error ignorado');
        else if (!real.length && sets.length && !WARN.test(others))
          add(err, 'solo apaga el indicador de carga');
      }
    }
    ts.forEachChild(n, visit);
  })(src);
}
const by = (k) =>
  Object.fromEntries(
    Object.entries(
      found.reduce((a, f) => {
        a[f[k]] = (a[f[k]] ?? 0) + 1;
        return a;
      }, {}),
    ).sort((a, b) => b[1] - a[1]),
  );
const area = (f) =>
  f.archivo
    .replace('apps/core/client-web/src/app/', '')
    .split('/')
    .slice(0, 2)
    .join('/');
const resumen = {
  archivos_leidos: files.length,
  casos: found.length,
  en_componentes: found.filter((f) => f.componente).length,
  componentes: new Set(
    found.filter((f) => f.componente).map((f) => f.clase + f.archivo),
  ).size,
  por_forma: by('forma'),
  por_area: Object.fromEntries(
    Object.entries(
      found
        .filter((f) => f.componente)
        .reduce((a, f) => {
          a[area(f)] = (a[area(f)] ?? 0) + 1;
          return a;
        }, {}),
    ).sort((a, b) => b[1] - a[1]),
  ),
};
fs.writeFileSync(out, JSON.stringify({ resumen, casos: found }, null, 1));
console.log(JSON.stringify(resumen, null, 1));
