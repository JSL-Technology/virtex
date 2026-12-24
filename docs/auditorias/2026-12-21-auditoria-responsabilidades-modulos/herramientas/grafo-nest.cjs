/**
 * Grafo real de módulos de NestJS: lee `@Module({ imports })`, distingue los que van con forwardRef,
 * y dice qué ciclos hay de verdad entre módulos y si cada forwardRef hace falta (ciclo entre archivos).
 */
const fs = require('fs'),
  path = require('path');
const raiz = process.argv[2];
const ts = require(path.join(raiz, 'node_modules/typescript'));
const base = path.join(raiz, 'apps/backend/api/src/app');
const caminar = (d) =>
  fs
    .readdirSync(d, { withFileTypes: true })
    .flatMap((e) =>
      e.isDirectory() ? caminar(path.join(d, e.name)) : [path.join(d, e.name)],
    );
const archivos = caminar(base).filter(
  (f) =>
    f.endsWith('.ts') && !/\.(spec|test)\.ts$/.test(f) && !f.endsWith('.d.ts'),
);
const resolver = (f, e) => {
  if (!e.startsWith('.')) return null;
  const abs = path.resolve(path.dirname(f), e);
  return (
    [abs + '.ts', path.join(abs, 'index.ts')].find((x) => fs.existsSync(x)) ??
    null
  );
};
const imps = new Map(),
  mods = new Map();
for (const f of archivos) {
  const s = ts.createSourceFile(
    f,
    fs.readFileSync(f, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const dest = new Set();
  for (const n of s.statements)
    if (
      (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) &&
      n.moduleSpecifier &&
      !(n.importClause && n.importClause.isTypeOnly)
    ) {
      const d = resolver(f, n.moduleSpecifier.text);
      if (d) dest.add(d);
    }
  imps.set(f, dest);
  for (const c of s.statements.filter(ts.isClassDeclaration))
    for (const dec of ts.getDecorators(c) ?? []) {
      const l = dec.expression;
      if (
        !ts.isCallExpression(l) ||
        l.expression.getText(s) !== 'Module' ||
        !l.arguments[0] ||
        !ts.isObjectLiteralExpression(l.arguments[0])
      )
        continue;
      const p = l.arguments[0].properties.find(
        (x) => ts.isPropertyAssignment(x) && x.name.getText(s) === 'imports',
      );
      const lista = [];
      if (p && ts.isArrayLiteralExpression(p.initializer))
        for (const e of p.initializer.elements) {
          let x = e,
            fr = false;
          if (
            ts.isCallExpression(e) &&
            e.expression.getText(s) === 'forwardRef'
          ) {
            fr = true;
            x = e.arguments[0].body;
          }
          const nombre = x.getText(s).split(/[.(]/)[0];
          lista.push({
            nombre,
            fr,
            linea: s.getLineAndCharacterOfPosition(e.getStart()).line + 1,
          });
        }
      mods.set(c.name.text, {
        archivo: path.relative(base, f),
        abs: f,
        imports: lista,
      });
    }
}
const alcanza = (g, a, b) => {
  const v = new Set(),
    cola = [[a]];
  while (cola.length) {
    const cam = cola.shift(),
      u = cam[cam.length - 1];
    for (const w of g(u)) {
      if (w === b) return [...cam, w];
      if (!v.has(w)) {
        v.add(w);
        cola.push([...cam, w]);
      }
    }
  }
  return null;
};
const gm = (m) =>
  (mods.get(m)?.imports ?? []).map((i) => i.nombre).filter((n) => mods.has(n));
const gf = (f) => imps.get(f) ?? [];
const L = [
  'AccountingModule',
  'PeriodLockModule',
  'JournalEntriesModule',
  'ChartOfAccountsModule',
  'FixedAssetsModule',
  'DepreciationModule',
  'ConsolidationModule',
  'IntercompanyModule',
  'FinancialReportingModule',
  'DimensionsModule',
  'BudgetsModule',
  'AuditModule',
  'WorkflowsModule',
];
for (const m of L) {
  const d = mods.get(m);
  if (!d) {
    console.log(m, '(no existe con ese nombre)');
    continue;
  }
  console.log(`\n${m}  ${d.archivo}`);
  for (const i of d.imports.filter((x) => mods.has(x.nombre))) {
    const vuelta = alcanza(gm, i.nombre, m);
    const vueltaF = i.fr ? alcanza(gf, mods.get(i.nombre).abs, d.abs) : null;
    console.log(
      `   :${i.linea} ${i.fr ? 'forwardRef ' : ''}${i.nombre}${vuelta ? '   ⟲ ciclo de módulos: ' + vuelta.join(' → ') : ''}${i.fr ? (vueltaF ? '   [hace falta: ' + vueltaF.map((x) => path.relative(base, x)).join(' → ') + ']' : '   [ningún archivo vuelve: el forwardRef sobra]') : ''}`,
    );
  }
}
let total = 0,
  sobran = 0;
for (const [m, d] of mods)
  for (const i of d.imports.filter((x) => x.fr)) {
    total++;
    if (mods.has(i.nombre) && !alcanza(gf, mods.get(i.nombre).abs, d.abs)) {
      sobran++;
    }
  }
console.log(
  `\nforwardRef en todo el backend: ${total}; sin camino de vuelta entre archivos: ${sobran}`,
);
