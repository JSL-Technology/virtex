// Funciones, tipos, expresiones regulares y constantes escritas más de una vez.
//
// Compara el cuerpo de cada función con las variables locales numeradas: dos funciones que hacen lo
// mismo con otros nombres salen juntas. Para los tipos, junta las interfaces por nombre y dice cuándo
// dos con el mismo nombre no tienen los mismos miembros. No decide si es un defecto: da la lista.
//
//   node repeticiones.mjs funciones|tipos|regex|constantes [minimo] [todo]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const ts = createRequire(resolve(root, 'package.json'))('typescript');
const mode = process.argv[2] ?? 'funciones';
const MIN = Number(process.argv[3] ?? 60);
const withTests = process.argv.includes('todo');

const isSource = (file) => (file.endsWith('.ts') || file.endsWith('.mjs')) && !file.endsWith('.d.ts') && !file.includes('/migrations/');
const isTest = (file) => file.endsWith('.spec.ts') || file.endsWith('.test.mjs') || file.includes('/testing/') || file.includes('e2e');

const files = execFileSync('git', ['ls-files', 'apps', 'libs', 'platform', 'packages', 'tools'], { cwd: root, encoding: 'utf8', maxBuffer: 1e8 })
  .split('\n')
  .filter((file) => isSource(file) && (withTests || !isTest(file)));

const found = new Map();
const put = (key, value) => found.set(key, [...(found.get(key) ?? []), value]);
const printer = ts.createPrinter({ removeComments: true });

/** Los símbolos del cuerpo, con las variables locales sustituidas por su orden de aparición. */
function tokensOf(fn, source) {
  const names = new Map();
  const tokens = [];
  const walk = (n) => {
    if (ts.isIdentifier(n)) {
      const parent = n.parent;
      const declares = (ts.isParameter(parent) || ts.isVariableDeclaration(parent) || ts.isBindingElement(parent)) && parent.name === n;
      if (declares && !names.has(n.text)) names.set(n.text, 'v' + names.size);
      const isProperty = ts.isPropertyAccessExpression(parent) && parent.name === n;
      tokens.push(!isProperty && names.has(n.text) ? names.get(n.text) : n.text);
      return;
    }
    const children = n.getChildren(source);
    if (children.length === 0) tokens.push(n.getText(source));
    else children.forEach(walk);
  };
  fn.parameters.forEach((p) => walk(p.name));
  tokens.push('=>');
  walk(fn.body);
  return tokens;
}

const isFunction = (n) => ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n);

for (const file of files) {
  const source = ts.createSourceFile(file, readFileSync(resolve(root, file), 'utf8'), ts.ScriptTarget.Latest, true);
  const at = (node) => file + ':' + (source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1);
  const visit = (node) => {
    if (mode === 'funciones' && isFunction(node) && node.body) {
      const tokens = tokensOf(node, source);
      if (tokens.length >= MIN) {
        const holder = node.parent;
        const name = node.name?.getText(source) ?? (ts.isVariableDeclaration(holder) ? holder.name.getText(source) : '(anónima)');
        put(createHash('sha1').update(tokens.join(' ')).digest('hex'), { at: at(node), file, name, size: tokens.length });
      }
    }
    if (mode === 'tipos') {
      const list = ts.isInterfaceDeclaration(node) ? node.members : ts.isTypeAliasDeclaration(node) && ts.isTypeLiteralNode(node.type) ? node.type.members : null;
      const members = (list ?? []).map((m) => m.name?.getText(source).replaceAll("'", '')).filter(Boolean).sort();
      if (members.length >= 3) put(node.name.text, { at: at(node), file, members });
    }
    if (mode === 'regex' && ts.isRegularExpressionLiteral(node) && node.text.length >= 12) put(node.text, { at: at(node), file });
    if (mode === 'constantes' && ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const name = node.name.text;
      if (name.length > 3 && name === name.toUpperCase()) {
        const value = printer.printNode(ts.EmitHint.Unspecified, node.initializer, source).replace(/\s+/g, ' ').slice(0, 140);
        put(name, { at: at(node), file, value });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

const weight = (group) => group.length * (group[0].size ?? 1);
const repeated = [...found].filter(([, group]) => new Set(group.map((x) => x.file)).size > 1).sort((a, b) => weight(b[1]) - weight(a[1]));
const distinct = (values) => new Set(values).size > 1;

console.log(repeated.length + ' grupos repetidos en más de un archivo, de ' + files.length + ' archivos leídos.');
for (const [key, group] of repeated) {
  if (mode === 'funciones') console.log('\n## ' + group.length + ' × ' + group[0].size + ' símbolos: ' + [...new Set(group.map((x) => x.name))].join(', '));
  if (mode === 'tipos') console.log('\n## ' + key + ': ' + group.length + ' copias' + (distinct(group.map((x) => x.members.join())) ? ' DISTINTAS' : ''));
  if (mode === 'regex') console.log('\n## ' + key.slice(0, 120) + ': ' + group.length);
  if (mode === 'constantes') console.log('\n## ' + key + ': ' + group.length + (distinct(group.map((x) => x.value)) ? ' DISTINTAS' : ''));
  const all = mode === 'tipos' ? [...new Set(group.flatMap((x) => x.members))] : [];
  for (const x of group) {
    const missing = mode === 'tipos' ? '  (' + x.members.length + ') falta: ' + all.filter((m) => !x.members.includes(m)).slice(0, 8).join(',') : '';
    const value = x.value === undefined ? '' : '  = ' + x.value;
    console.log('   ' + x.at + missing + value);
  }
}
