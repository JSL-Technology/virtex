// Quién LEE cada dato que el servidor guarda, columna por columna y con los tipos del compilador.
//
// El problema de las plantillas es una columna (`document_nodes.template_type`) que la persona puede
// escribir y que ninguna parte del producto usa para decidir nada: solo se vuelve a enseñar. Buscar la
// palabra no lo encuentra, porque la palabra aparece en el DTO, en la entidad, en el servicio que la
// guarda y en la pantalla que la pinta. Esto resuelve cada acceso con el comprobador de tipos y separa:
//
//   escribe   asignación, o propiedad de un objeto literal
//   eco       lectura que solo copia el valor a una propiedad del mismo nombre (la respuesta)
//   filtro    `where`/`order`/`select` de TypeORM, 'alias.propiedad' de un constructor de consultas, SQL
//   usa       cualquier otra lectura: una condición, un cálculo, un argumento
//   base      una función, una vista, un disparador o una política de PostgreSQL la nombra
//   plantilla un correo o la factura impresa la escriben · motor  la lee el motor de IA (Python)
//   cliente   archivos de la web y de la caja donde aparece el nombre de la propiedad
//
//   node --max-old-space-size=6000 consumidores.cjs <salida.json> [objetos-de-la-base.sql]
//
// El segundo argumento es la salida de `objetos-de-la-base.sql` (psql -At -f): sin él, una columna que
// solo lee una función de la base parecería no tener lector.
const { execFileSync } = require('node:child_process');
const { readFileSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const ts = createRequire(path.join(root, 'package.json'))('typescript');
const configPath = path.join(root, 'apps/backend/api/tsconfig.app.json');
const config = ts.getParsedCommandLineOfConfigFile(configPath, { noEmit: true, incremental: false, composite: false }, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (d) => { throw new Error(String(d.messageText)); } });
const program = ts.createProgram({ rootNames: config.fileNames, options: config.options });
const checker = program.getTypeChecker();
const appRoot = path.join(root, 'apps/backend/api/src/app') + path.sep;
const sources = program.getSourceFiles().filter((s) => s.fileName.startsWith(appRoot) && !/\.(spec|testing|eval)\.ts$/.test(s.fileName) && !s.fileName.includes('/migrations/'));
const rel = (f) => path.relative(root, f);
const moduleOf = (f) => path.relative(appRoot, f).split(path.sep)[0];
const at = (s, node) => rel(s.fileName) + ':' + (s.getLineAndCharacterOfPosition(node.getStart(s)).line + 1);

// 1. Las columnas de cada entidad, y las propiedades de cada DTO de entrada.
const columns = new Map(); // declaración → ficha
const dto = new Map(); // nombre de propiedad → [dto]
const COLUMN = /^(Column|PrimaryColumn|sealedColumn|EnumColumn)\b/;
const VALIDATOR = /^(Is[A-Z]|Validate|Min|Max|Length|Matches|Allow|Transform|Type|Array|Not|ApiProperty)/;
// Una elección (sí/no, opción, número, referencia) sin lector es una promesa; un texto descriptivo, no.
const kindOf = (member) => {
  const type = checker.getNonNullableType(checker.getTypeAtLocation(member));
  const parts = type.isUnion() ? type.types : [type];
  if (parts.every((t) => t.flags & ts.TypeFlags.BooleanLike)) return 'sí/no';
  if (parts.every((t) => t.flags & (ts.TypeFlags.EnumLike | ts.TypeFlags.StringLiteral | ts.TypeFlags.NumberLiteral))) return 'opción';
  if (type.flags & ts.TypeFlags.NumberLike) return 'número';
  if (type.flags & ts.TypeFlags.StringLike) return /Id$/.test(member.name.getText()) ? 'referencia' : 'texto';
  if (type.symbol?.name === 'Date') return 'fecha';
  return 'objeto';
};
for (const s of sources) {
  const visit = (node) => {
    if (ts.isClassDeclaration(node) && node.name) {
      const names = (ts.getDecorators(node) ?? []).map((d) => d.expression.getText(s));
      const entity = names.find((d) => /^(Entity|ChildEntity|ViewEntity)\(/.test(d));
      for (const m of node.members) {
        if (!ts.isPropertyDeclaration(m)) continue;
        const decorators = (ts.getDecorators(m) ?? []).map((d) => d.expression.getText(s));
        if (decorators.some((d) => COLUMN.test(d))) {
          const text = decorators.find((d) => COLUMN.test(d));
          columns.set(m, {
            entidad: node.name.text, tabla: entity?.match(/['"]([\w.]+)['"]/)?.[1] ?? null, propiedad: m.name.getText(s),
            tipo: kindOf(m), columna: text.match(/name:\s*['"](\w+)['"]/)?.[1] ?? m.name.getText(s), modulo: moduleOf(s.fileName), donde: at(s, m),
            escribe: [], eco: [], filtro: [], usa: [],
          });
        } else if (/dto/i.test(s.fileName) && decorators.some((d) => VALIDATOR.test(d))) {
          const key = m.name.getText(s);
          dto.set(key, [...(dto.get(key) ?? []), node.name.text + '@' + moduleOf(s.fileName)]);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(s);
}

// 2. Cada acceso, resuelto a su declaración.
const declarationOf = (symbol) => {
  if (!symbol) return null;
  let s = symbol;
  if (s.flags & ts.SymbolFlags.Alias) s = checker.getAliasedSymbol(s);
  for (const d of s.declarations ?? []) if (columns.has(d)) return columns.get(d);
  // Partial<Entity>, Pick<Entity>…: el símbolo mapeado conserva las declaraciones de origen.
  for (const t of s.links?.syntheticOrigin?.declarations ?? []) if (columns.has(t)) return columns.get(t);
  return null;
};
const FILTERS = new Set(['where', 'order', 'select', 'relations']);
const inFilter = (node) => {
  for (let p = node.parent, hops = 0; p && hops < 12; p = p.parent, hops += 1) {
    if (ts.isPropertyAssignment(p) && FILTERS.has(p.name.getText())) return true;
    if (ts.isCallExpression(p) && ts.isPropertyAccessExpression(p.expression) && /^(findOneBy|findBy|countBy|delete|existsBy|findOneByOrFail)$/.test(p.expression.name.text)) return true;
    if (ts.isBlock(p)) return false;
  }
  return false;
};
const classify = (node) => {
  let n = node;
  while (n.parent && (ts.isNonNullExpression(n.parent) || ts.isParenthesizedExpression(n.parent) || ts.isAsExpression(n.parent))) n = n.parent;
  const p = n.parent;
  if (!p) return 'usa';
  if (ts.isBinaryExpression(p) && p.left === n && p.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && p.operatorToken.kind <= ts.SyntaxKind.LastAssignment) return 'escribe';
  const name = ts.isPropertyAccessExpression(node) ? node.name.text : null;
  // x: e.x · x: e.x ?? null · { x: e.x } pasado a otra función también es eco si conserva el nombre
  let up = p, inner = n;
  while (up && ((ts.isBinaryExpression(up) && up.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) || ts.isConditionalExpression(up) || ts.isParenthesizedExpression(up))) { inner = up; up = up.parent; }
  if (up && ts.isPropertyAssignment(up) && up.initializer === inner && up.name.getText() === name) return 'eco';
  if (up && ts.isBinaryExpression(up) && up.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(up.left) && up.left.name.text === name) return 'eco';
  return 'usa';
};
const strings = []; // para el SQL a mano y los constructores de consultas
for (const s of sources) {
  const file = rel(s.fileName);
  const visit = (node) => {
    if (ts.isPropertyAccessExpression(node)) {
      const c = declarationOf(checker.getSymbolAtLocation(node.name));
      if (c) c[classify(node)].push(at(s, node));
    } else if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const type = checker.getTypeAtLocation(node.parent);
      const key = (node.propertyName ?? node.name).getText(s);
      const c = declarationOf(type.getProperty(key));
      if (c) c.usa.push(at(s, node));
    } else if ((ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) && ts.isObjectLiteralExpression(node.parent)) {
      // `where` acepta un objeto o una lista de ellos, y `create` un parcial: el tipo esperado es una unión.
      const type = checker.getContextualType(node.parent);
      const key = node.name.getText(s);
      const c = (type ? (type.isUnion() ? type.types : [type]) : []).map((t) => declarationOf(checker.getApparentType(t).getProperty(key))).find(Boolean);
      if (c) c[inFilter(node) ? 'filtro' : 'escribe'].push(at(s, node));
    } else if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) {
      const text = node.getText(s);
      if (text.length > 3) strings.push({ file, line: s.getLineAndCharacterOfPosition(node.getStart(s)).line + 1, text });
      if (ts.isTemplateExpression(node)) { ts.forEachChild(node, visit); return; }
    }
    ts.forEachChild(node, visit);
  };
  visit(s);
}

const full = new Map(sources.map((s) => [rel(s.fileName), s.text]));
const known = new Map();
const knows = (file, c) => {
  const key = file + '|' + c.entidad;
  if (!known.has(key)) known.set(key, new RegExp('\\b(' + c.entidad + (c.tabla ? '|' + c.tabla : '') + ')\\b').test(full.get(file) ?? ''));
  return known.get(key);
};

// 3. Menciones en textos: 'alias.propiedad' o el nombre de la columna en un SQL que nombra su tabla.
const index = new Map();
for (const t of strings) for (const w of new Set(t.text.match(/[A-Za-z_]\w*/g) ?? [])) { if (!index.has(w)) index.set(w, []); index.get(w).push(t); }
for (const c of columns.values()) {
  const seen = new Set();
  for (const t of index.get(c.columna) ?? []) if (c.tabla && new RegExp('\\b' + c.tabla + '\\b').test(t.text) && /select|update|insert|from|join|where/i.test(t.text)) seen.add(t.file + ':' + t.line);
  // 'alias.propiedad' solo cuenta en un archivo que conoce la entidad.
  for (const t of index.get(c.propiedad) ?? []) if (knows(t.file, c) && new RegExp('\\b\\w+\\."?' + c.propiedad + '\\b').test(t.text)) seen.add(t.file + ':' + t.line);
  for (const t of index.get(c.columna) ?? []) if (knows(t.file, c) && new RegExp('\\b\\w+\\."?' + c.columna + '\\b').test(t.text)) seen.add(t.file + ':' + t.line);
  c.sql = [...seen];
}

// 4. Los otros lectores: la base de datos, las plantillas, el motor de IA y las pantallas.
const tracked = (globs) => execFileSync('git', ['ls-files', ...globs], { cwd: root, encoding: 'utf8', maxBuffer: 1e8 }).split('\n').filter(Boolean);
const words = (files) => {
  const map = new Map();
  for (const f of files) for (const w of new Set(readFileSync(path.join(root, f), 'utf8').match(/[A-Za-z_]\w*/g) ?? [])) { if (!map.has(w)) map.set(w, []); map.get(w).push(f); }
  return map;
};
const templates = words(tracked(['apps/backend/api/src/app/**/*.hbs']));
const engine = words(tracked(['apps/ai-engine/src/**/*.py']));
const screens = words(tracked(['apps/core/client-web/src/app/**/*.ts', 'apps/core/client-web/src/app/**/*.html', 'apps/pos/src/app/**/*.ts', 'apps/pos/src/app/**/*.html']).filter((f) => !/\.spec\.ts$/.test(f)));
// Cada objeto de la base es una línea «nombre|definición»; cuenta el que nombra la tabla y la columna.
const objects = process.argv[3] ? readFileSync(process.argv[3], 'utf8').split('\u0001').filter((o) => o.trim()) : [];
const objectWords = objects.map((o) => ({ name: o.trim().split('|')[0], words: new Set(o.match(/[A-Za-z_]\w*/g) ?? []) }));
for (const c of columns.values()) {
  c.base = c.tabla ? objectWords.filter((o) => o.words.has(c.tabla) && o.words.has(c.columna)).map((o) => o.name) : [];
  c.plantilla = templates.get(c.propiedad) ?? [];
  c.motor = c.columna.includes('_') ? (engine.get(c.columna) ?? []) : [];
  c.cliente = (screens.get(c.propiedad) ?? []).length;
}
const out = [...columns.values()].map((c) => ({ ...c, dto: dto.get(c.propiedad) ?? [] }));
writeFileSync(process.argv[2], JSON.stringify(out, null, 1));
console.log(out.length + ' columnas de ' + new Set(out.map((c) => c.entidad)).size + ' entidades en ' + new Set(out.map((c) => c.modulo)).size + ' carpetas; ' + sources.length + ' archivos leídos');
