// Listas de valores escritas más de una vez.
//
// Recorre todo el TypeScript del proyecto con el compilador, saca cada conjunto cerrado de valores
// de texto (enum, unión de literales, array constante, mapa por valor) y agrupa los que dicen lo mismo
// o casi lo mismo en archivos distintos. No decide si es un defecto: da la lista para mirarla.
//
//   node listas.mjs [--min=3] [--parecido=0.8] [--json=salida.json]
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const ts = createRequire(resolve(root, 'package.json'))('typescript');
const option = (name, fallback) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const MIN = Number(option('min', 3));
const LIKE = Number(option('parecido', 0.8));

const files = execFileSync('git', ['ls-files', 'apps', 'libs', 'platform', 'packages'], { cwd: root, encoding: 'utf8', maxBuffer: 1e8 })
  .split('\n')
  .filter((f) => /\.ts$/.test(f) && !/\.d\.ts$|\.spec\.ts$|\/migrations\/|\/testing\/|e2e/.test(f));

const sets = [];
const add = (file, source, node, kind, name, values) => {
  const unique = [...new Set(values)];
  if (unique.length < MIN || unique.length !== values.length) return;
  const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
  sets.push({ file, line: line + 1, kind, name, values: unique });
};
const text = (n) => (n && ts.isStringLiteralLike(n) ? n.text : null);

for (const file of files) {
  const source = ts.createSourceFile(file, readFileSync(resolve(root, file), 'utf8'), ts.ScriptTarget.Latest, true);
  const nameOf = (node) => {
    for (let p = node.parent; p; p = p.parent) {
      if (p.name && ts.isIdentifier(p.name)) return p.name.text;
      if (ts.isStatement(p)) break;
    }
    return '(sin nombre)';
  };
  const visit = (node) => {
    if (ts.isEnumDeclaration(node)) {
      const v = node.members.map((m) => text(m.initializer));
      if (v.every((x) => x !== null)) add(file, source, node, 'enum', node.name.text, v);
    } else if (ts.isUnionTypeNode(node)) {
      const v = node.types.map((t) => (ts.isLiteralTypeNode(t) ? text(t.literal) : null)).filter((x) => x !== null);
      if (v.length >= MIN && v.length >= node.types.length - 1) add(file, source, node, 'unión', nameOf(node), v);
    } else if (ts.isArrayLiteralExpression(node)) {
      const direct = node.elements.map(text);
      if (direct.length && direct.every((x) => x !== null)) add(file, source, node, 'lista', nameOf(node), direct);
      else {
        // [{ value: 'A', label: … }, …]: la lista de opciones de un desplegable.
        for (const key of ['value', 'code', 'id', 'key']) {
          const v = node.elements.map((e) => {
            if (!ts.isObjectLiteralExpression(e)) return null;
            const p = e.properties.find((q) => ts.isPropertyAssignment(q) && q.name.getText(source) === key);
            return p ? text(p.initializer) : null;
          });
          if (v.length && v.every((x) => x !== null)) {
            add(file, source, node, `opciones(${key})`, nameOf(node), v);
            break;
          }
        }
      }
    } else if (ts.isObjectLiteralExpression(node)) {
      const names = node.properties.map((p) => (ts.isPropertyAssignment(p) ? (ts.isIdentifier(p.name) ? p.name.text : text(p.name)) : null));
      if (names.length >= MIN && names.every((n) => n && /^[A-Z][A-Z0-9_]+$/.test(n))) add(file, source, node, 'mapa', nameOf(node), names);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

// Agrupar por parecido (Jaccard) con un índice por valor para no comparar todo con todo.
const parent = sets.map((_, i) => i);
const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
const byValue = new Map();
sets.forEach((s, i) => s.values.forEach((v) => byValue.set(v, [...(byValue.get(v) ?? []), i])));
sets.forEach((s, i) => {
  const shared = new Map();
  for (const v of s.values) for (const j of byValue.get(v)) if (j > i) shared.set(j, (shared.get(j) ?? 0) + 1);
  for (const [j, n] of shared) {
    const union = s.values.length + sets[j].values.length - n;
    if (n / union >= LIKE) parent[find(j)] = find(i);
  }
});
const groups = new Map();
sets.forEach((s, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), s]));
const repeated = [...groups.values()].filter((g) => new Set(g.map((s) => s.file)).size > 1).sort((a, b) => b.length - a.length);

const same = (g) => new Set(g.map((s) => [...s.values].sort().join('|'))).size === 1;
console.log(`${sets.length} conjuntos en ${files.length} archivos; ${repeated.length} grupos en más de un archivo, ${repeated.filter((g) => !same(g)).length} con diferencias entre copias.\n`);
for (const g of repeated) {
  const all = [...new Set(g.flatMap((s) => s.values))];
  console.log(`## ${g.length} copias en ${new Set(g.map((s) => s.file)).size} archivos ${same(g) ? '' : '· DISTINTAS'} — ${all.slice(0, 9).join(', ')}${all.length > 9 ? '…' : ''}`);
  for (const s of g) {
    const missing = all.filter((v) => !s.values.includes(v));
    console.log(`   ${s.kind.padEnd(16)} ${s.name}  ${s.file}:${s.line}${missing.length ? `  FALTA ${missing.join(',')}` : ''}`);
  }
}
if (option('json')) writeFileSync(option('json'), JSON.stringify(repeated, null, 1));
