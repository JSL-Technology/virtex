// Lo que el servidor ACEPTA y después no mira.
//
// Un campo de un DTO de entrada que ninguna línea lee, y que tampoco llega a una columna del mismo
// nombre por una copia entera (`...dto`, `create(dto)`, `merge(…, dto)`), es una opción que se puede
// enviar sin ningún efecto: la petición responde 200 y nadie se entera.
//
//   node --max-old-space-size=6000 entradas-ignoradas.cjs <columnas.json>
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const ts = createRequire(path.join(root, 'package.json'))('typescript');
const config = ts.getParsedCommandLineOfConfigFile(path.join(root, 'apps/backend/api/tsconfig.app.json'), { noEmit: true, incremental: false, composite: false }, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (d) => { throw new Error(String(d.messageText)); } });
const program = ts.createProgram({ rootNames: config.fileNames, options: config.options });
const checker = program.getTypeChecker();
const appRoot = path.join(root, 'apps/backend/api/src/app') + path.sep;
const sources = program.getSourceFiles().filter((s) => s.fileName.startsWith(appRoot) && !/\.(spec|testing|eval)\.ts$/.test(s.fileName) && !s.fileName.includes('/migrations/'));
const rel = (f) => path.relative(root, f);
const moduleOf = (f) => path.relative(appRoot, f).split(path.sep)[0];
const VALIDATOR = /^(Is[A-Z]|Validate|Min|Max|Length|Matches|Allow|Array|Not|Trim)/;

const fields = new Map(); // declaración → ficha
for (const s of sources) {
  if (!/dto/i.test(s.fileName) && !/controller/.test(s.fileName)) continue;
  const visit = (node) => {
    if (ts.isClassDeclaration(node) && node.name && !/Response|View|Result/.test(node.name.text)) {
      for (const m of node.members) {
        if (!ts.isPropertyDeclaration(m)) continue;
        if (!(ts.getDecorators(m) ?? []).some((d) => VALIDATOR.test(d.expression.getText(s)))) continue;
        fields.set(m, { clase: node.name.text, campo: m.name.getText(s), modulo: moduleOf(s.fileName), donde: rel(s.fileName) + ':' + (s.getLineAndCharacterOfPosition(m.getStart(s)).line + 1), lecturas: 0 });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(s);
}
const declared = (symbol, seen = new Set()) => {
  if (!symbol || seen.has(symbol)) return [];
  seen.add(symbol);
  const own = [...(symbol.declarations ?? []), ...(symbol.links?.syntheticOrigin?.declarations ?? [])].filter((d) => fields.has(d));
  // Una propiedad de una unión o intersección reúne las de sus miembros.
  return own.length ? own : (symbol.links?.containingType?.types ?? []).flatMap((t) => declared(t.getProperty(symbol.name), seen));
};
const wholes = new Map(); // módulo → se copia un DTO entero
for (const s of sources) {
  const visit = (node) => {
    if (ts.isPropertyAccessExpression(node) && !(ts.isBinaryExpression(node.parent) && node.parent.left === node && node.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken)) {
      for (const d of declared(checker.getSymbolAtLocation(node.name))) fields.get(d).lecturas += 1;
    } else if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const type = checker.getTypeAtLocation(node.parent);
      for (const d of declared(type.getProperty((node.propertyName ?? node.name).getText(s)))) fields.get(d).lecturas += 1;
    } else if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
      for (const d of declared(checker.getTypeAtLocation(node.expression).getProperty(node.argumentExpression.text))) fields.get(d).lecturas += 1;
    } else if (ts.isStringLiteralLike(node) && fields.size) {
      wholes.set(moduleOf(s.fileName), (wholes.get(moduleOf(s.fileName)) ?? new Set()).add(node.text));
    }
    ts.forEachChild(node, visit);
  };
  visit(s);
}
// Interfaces propias del servicio con el mismo campo: el DTO se pasa tal cual a un método que lo lee por su tipo.
const byName = new Map();
for (const s of sources) {
  const visit = (node) => {
    if (ts.isPropertyAccessExpression(node)) { const k = moduleOf(s.fileName) + '|' + node.name.text; byName.set(k, (byName.get(k) ?? 0) + 1); }
    if (ts.isBindingElement(node)) { const k = moduleOf(s.fileName) + '|' + (node.propertyName ?? node.name).getText(s); byName.set(k, (byName.get(k) ?? 0) + 1); }
    ts.forEachChild(node, visit);
  };
  visit(s);
}
const columns = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const stored = new Set(columns.map((c) => c.modulo + '|' + c.propiedad));
const ignored = [...fields.values()].filter((f) => !f.lecturas && !stored.has(f.modulo + '|' + f.campo));
for (const f of ignored.sort((a, b) => a.modulo.localeCompare(b.modulo))) {
  const named = byName.get(f.modulo + '|' + f.campo) ?? 0;
  const quoted = wholes.get(f.modulo)?.has(f.campo) ? 'sí' : 'no';
  console.log([f.modulo, f.clase + '.' + f.campo, f.donde, 'mismo nombre leído en el módulo: ' + named, 'nombrado entre comillas: ' + quoted].join('\t'));
}
console.error(`${fields.size} campos de entrada; ${ignored.length} sin lector directo ni columna del mismo nombre en su módulo`);
