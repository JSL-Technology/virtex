/**
 * Mide, con el analizador de TypeScript, quién importa a quién entre las carpetas del libro mayor.
 * Cuenta por separado: sentencias de import, símbolos, archivos, y qué clase de cosa se importa.
 * Uso: node acoplamiento.cjs <raíz del repo> <salida.json>
 */
const fs = require('fs'),
  path = require('path');
const raiz = process.argv[2],
  salida = process.argv[3];
const ts = require(path.join(raiz, 'node_modules/typescript'));
const base = path.join(raiz, 'apps/backend/api/src/app');
const carpetas = fs
  .readdirSync(base)
  .filter((d) => fs.statSync(path.join(base, d)).isDirectory());
const caminar = (d) =>
  fs
    .readdirSync(d, { withFileTypes: true })
    .flatMap((e) =>
      e.isDirectory() ? caminar(path.join(d, e.name)) : [path.join(d, e.name)],
    );
const esPrueba = (f) =>
  /\.(spec|test|e2e-spec|int-spec)\.ts$/.test(f) ||
  /[\\/](testing|__tests__|__mocks__)[\\/]/.test(f);
const clase = (f) =>
  /\.entity\.ts$/.test(f) || /[\\/]entities[\\/]/.test(f)
    ? 'entidad'
    : /\.module\.ts$/.test(f)
      ? 'módulo'
      : /\.dto\.ts$/.test(f) || /[\\/]dto[\\/]/.test(f)
        ? 'dto'
        : /[\\/]enums?[\\/]/.test(f) || /\.enum\.ts$/.test(f)
          ? 'enum'
          : /\.(service|provisioner|processor|handler|source|provider)\.ts$/.test(
                f,
              )
            ? 'servicio'
            : /\.guard\.ts$/.test(f) || /[\\/]guards[\\/]/.test(f)
              ? 'guard'
              : /\.(contract|port|event|events)\.ts$/.test(f)
                ? 'contrato'
                : 'otro';
const aristas = [];
for (const c of carpetas)
  for (const f of caminar(path.join(base, c)).filter(
    (x) => x.endsWith('.ts') && !x.endsWith('.d.ts'),
  )) {
    const fuente = ts.createSourceFile(
      f,
      fs.readFileSync(f, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    );
    const visitar = (n) => {
      let espec = null,
        simbolos = [],
        soloTipo = false,
        forma = 'import';
      if (
        (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) &&
        n.moduleSpecifier
      ) {
        espec = n.moduleSpecifier.text;
        forma = ts.isImportDeclaration(n) ? 'import' : 'export';
        const cl = n.importClause;
        if (cl) {
          soloTipo = !!cl.isTypeOnly;
          if (cl.name) simbolos.push(cl.name.text);
          const nb = cl.namedBindings;
          if (nb) {
            if (ts.isNamespaceImport(nb)) simbolos.push('* as ' + nb.name.text);
            else {
              simbolos.push(
                ...nb.elements.map((e) => (e.propertyName ?? e.name).text),
              );
              if (nb.elements.length && nb.elements.every((e) => e.isTypeOnly))
                soloTipo = true;
            }
          }
        }
      } else if (
        ts.isCallExpression(n) &&
        n.expression.kind === ts.SyntaxKind.ImportKeyword &&
        n.arguments[0] &&
        ts.isStringLiteral(n.arguments[0])
      ) {
        espec = n.arguments[0].text;
        forma = 'import()';
      }
      if (espec && espec.startsWith('.')) {
        const abs = path.resolve(path.dirname(f), espec);
        const dest =
          [abs + '.ts', path.join(abs, 'index.ts'), abs].find(
            (x) => fs.existsSync(x) && fs.statSync(x).isFile(),
          ) ?? abs;
        const rel = path.relative(base, dest);
        if (!rel.startsWith('..')) {
          const a = rel.split(path.sep)[0];
          if (a !== c && carpetas.includes(a))
            aristas.push({
              de: c,
              a,
              archivo: path.relative(base, f),
              linea:
                fuente.getLineAndCharacterOfPosition(n.getStart()).line + 1,
              destino: rel,
              simbolos,
              soloTipo,
              forma,
              clase: clase(dest),
              prueba: esPrueba(f),
            });
        }
      }
      ts.forEachChild(n, visitar);
    };
    visitar(fuente);
  }
fs.writeFileSync(salida, JSON.stringify({ carpetas, aristas }, null, 1));
console.log(
  'carpetas',
  carpetas.length,
  'aristas entre carpetas',
  aristas.length,
  'sin pruebas',
  aristas.filter((x) => !x.prueba).length,
);
