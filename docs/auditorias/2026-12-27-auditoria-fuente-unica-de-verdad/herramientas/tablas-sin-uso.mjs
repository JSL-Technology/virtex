// Tablas y columnas que el código declara y nadie usa.
//
// Una columna que nadie lee es un segundo sitio donde el dato parece estar. Para cada entidad de TypeORM
// busca quién la usa fuera de su propio archivo, y para cada columna, cuántas veces se la nombra fuera de
// la entidad y de las migraciones, por su nombre en TypeScript o por su nombre en la base.
//
//   node tablas-sin-uso.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const ts = createRequire(path.join(root, 'package.json'))('typescript');
const files = execFileSync('git', ['ls-files', 'apps/backend/api/src'], { cwd: root, encoding: 'utf8', maxBuffer: 1e8 })
  .split('\n')
  .filter((f) => f.endsWith('.ts') && !f.includes('/migrations/') && !f.endsWith('.spec.ts'));
const text = new Map(files.map((f) => [f, readFileSync(path.join(root, f), 'utf8')]));

// Un índice de palabras por archivo, para no recorrer todo por cada columna.
const words = new Map();
for (const [file, content] of text) for (const w of new Set(content.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [])) words.set(w, [...(words.get(w) ?? []), file]);

const PLUMBING = /module\.ts$|tenant-table-classification\.ts$|financial-audit\.subscriber\.ts$|entities\/index\.ts$|database\/entities/;
const entities = [];
for (const [file, content] of text) {
  if (!content.includes('@Entity')) continue;
  const source = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true);
  source.forEachChild((node) => {
    if (!ts.isClassDeclaration(node)) return;
    const entity = (ts.getDecorators(node) ?? []).find((d) => d.expression.getText(source).startsWith('Entity('));
    if (!entity) return;
    const argument = entity.expression.arguments[0];
    const declared = argument ? argument.getText(source).match(/['"]([\w.]+)['"]/)?.[1] : null;
    const columns = [];
    for (const member of node.members) {
      if (!ts.isPropertyDeclaration(member)) continue;
      const decorator = (ts.getDecorators(member) ?? []).find((d) => /^(Column|ManyToOne|OneToMany|OneToOne|ManyToMany)\(/.test(d.expression.getText(source)));
      if (!decorator) continue;
      const kind = decorator.expression.expression.getText(source);
      const named = decorator.expression.getText(source).match(/name:\s*['"](\w+)['"]/)?.[1];
      columns.push({ name: member.name.getText(source), column: named ?? member.name.getText(source), kind, line: source.getLineAndCharacterOfPosition(member.getStart(source)).line + 1 });
    }
    entities.push({ file, name: node.name.text, table: declared ?? node.name.text, columns });
  });
}

console.log(entities.length + ' entidades.\n\n# Entidades que nadie usa fuera de su archivo, su módulo y las listas técnicas');
const unused = [];
for (const e of entities) {
  const by = (word) => (words.get(word) ?? []).filter((f) => f !== e.file && !PLUMBING.test(f));
  const users = [...new Set([...by(e.name), ...by(e.table)])];
  const real = users.filter((f) => !/entities\//.test(f) && !/\.entity\.ts$/.test(f));
  if (!real.length) {
    unused.push(e.name);
    console.log('  ' + e.table + '  (' + e.name + ')  ' + e.file + (users.length ? '  · solo la nombran otras entidades: ' + users.map((f) => path.basename(f)).join(', ') : ''));
  }
}

console.log('\n# Columnas que nadie nombra fuera de su entidad');
for (const e of entities) {
  if (unused.includes(e.name)) continue;
  const dead = e.columns.filter((c) => c.kind === 'Column' && ![...(words.get(c.name) ?? []), ...(words.get(c.column) ?? [])].some((f) => f !== e.file && !PLUMBING.test(f)));
  if (dead.length) console.log('  ' + e.table + ': ' + dead.map((c) => c.name + ' (:' + c.line + ')').join(', ') + '   ' + e.file);
}

console.log('\n# Columnas que solo nombran ficheros que no tocan esa entidad');
for (const e of entities) {
  if (unused.includes(e.name)) continue;
  const near = new Set([...(words.get(e.name) ?? []), ...(words.get(e.table) ?? [])]);
  const folder = e.file.split('/app/')[1].split('/')[0];
  const odd = e.columns.filter((c) => {
    if (c.kind !== 'Column') return false;
    const users = [...new Set([...(words.get(c.name) ?? []), ...(words.get(c.column) ?? [])])].filter((f) => f !== e.file && !PLUMBING.test(f));
    return users.length > 0 && !users.some((f) => near.has(f) || f.includes('/app/' + folder + '/'));
  });
  if (odd.length) console.log('  ' + e.table + ': ' + odd.map((c) => c.name + ' (:' + c.line + ')').join(', ') + '   ' + e.file);
}
