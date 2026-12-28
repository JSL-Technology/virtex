// Qué decide el programa por un texto que escribe o puede cambiar una persona.
//
// La carpeta de plantillas se busca por su nombre («Plantillas»): quien la renombra, la pierde. Esto
// recorre el código con los tipos del compilador y saca toda comparación, `switch`, `includes`,
// `startsWith`, expresión regular o filtro de TypeORM que enfrenta un campo de texto para personas
// (nombre, título, descripción, notas, motivo, cargo…) con un valor escrito en el código.
// También los códigos de cuenta o de rol escritos a mano, que son la otra forma del mismo defecto.
//
//   node --max-old-space-size=6000 decisiones-por-texto.cjs <tsconfig relativo a la raíz> [...]
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { createRequire } = require('node:module');

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const ts = createRequire(path.join(root, 'package.json'))('typescript');
const HUMAN = /^(name|title|description|label|notes?|reason|comment|jobTitle|department|position|companyName|commercialName|legalName|roleName|accountName|bankName|text|message|fileName|industry|category|zone|displayName|subject)$/;
let read = 0;
for (const project of process.argv.slice(2)) {
  const config = ts.getParsedCommandLineOfConfigFile(path.join(root, project), { noEmit: true, incremental: false, composite: false }, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (d) => { throw new Error(String(d.messageText)); } });
  const program = ts.createProgram({ rootNames: config.fileNames, options: config.options });
  const checker = program.getTypeChecker();
  // Un literal, una constante de módulo o un miembro de enumeración: un valor que decidió el código.
  const written = (node) => {
    if (ts.isStringLiteralLike(node)) return node.text.trim() ? node.text : null;
    if (ts.isRegularExpressionLiteral(node)) return node.text;
    if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
      let symbol = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(node) ? node.name : node);
      if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
      const d = symbol?.valueDeclaration;
      if (d && ts.isEnumMember(d)) return node.getText();
      if (d && ts.isVariableDeclaration(d) && ts.isSourceFile(d.parent.parent.parent) && d.initializer && (ts.isStringLiteralLike(d.initializer) || ts.isRegularExpressionLiteral(d.initializer))) return node.getText() + ' = ' + d.initializer.getText();
    }
    return null;
  };
  // Un campo de texto libre: si su tipo es una unión cerrada, es una lista y no un nombre.
  const human = (node) => {
    let n = node;
    while (ts.isParenthesizedExpression(n) || ts.isNonNullExpression(n) || ts.isAsExpression(n) || (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && /^(trim|toLowerCase|toUpperCase|normalize|toLocaleLowerCase)$/.test(n.expression.name.text))) n = ts.isCallExpression(n) ? n.expression.expression : n.expression;
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) n = n.left;
    const name = ts.isPropertyAccessExpression(n) ? n.name.text : null;
    if (!name || !HUMAN.test(name)) return null;
    const type = checker.getNonNullableType(checker.getTypeAtLocation(n));
    if (!(type.flags & ts.TypeFlags.String)) return null;
    const owner = checker.typeToString(checker.getNonNullableType(checker.getTypeAtLocation(n.expression)));
    if (/^(Error|DOMException|HttpErrorResponse|HttpException|unknown|any)$/.test(owner) || /Error\b/.test(owner)) return null; // el nombre de un error lo pone el código
    return `${owner.length > 60 ? owner.slice(0, 57) + '…' : owner}.${name}`;
  };
  for (const s of program.getSourceFiles()) {
    const file = path.relative(root, s.fileName);
    if (s.isDeclarationFile || file.startsWith('..') || file.includes('node_modules') || /\.(spec|testing|eval)\.ts$|\/migrations\/|\/testing\/|\/ai-evaluation\//.test(file)) continue;
    read += 1;
    const say = (node, what, value) => console.log(`${file}:${s.getLineAndCharacterOfPosition(node.getStart(s)).line + 1}\t${what}\t${value}\t${node.getText(s).replace(/\s+/g, ' ').slice(0, 110)}`);
    const visit = (node) => {
      if (ts.isBinaryExpression(node) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(node.operatorToken.kind)) {
        for (const [a, b] of [[node.left, node.right], [node.right, node.left]]) { const h = human(a), w = h && written(b); if (w) say(node, h, w); }
      } else if (ts.isSwitchStatement(node) && human(node.expression)) say(node, human(node.expression), 'switch');
      else if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const method = node.expression.name.text;
        if (/^(includes|startsWith|endsWith|match|indexOf)$/.test(method) && node.arguments[0]) { const h = human(node.expression.expression), w = h && written(node.arguments[0]); if (w) say(node, h, w); }
        if (method === 'test' && node.arguments[0]) { const h = human(node.arguments[0]), w = h && written(node.expression.expression); if (w) say(node, h, w); }
      } else if (ts.isPropertyAssignment(node) && HUMAN.test(node.name.getText(s))) {
        // where: { name: 'X' }
        let filter = false;
        for (let p = node.parent, hops = 0; p && hops < 6; p = p.parent, hops += 1) if (ts.isPropertyAssignment(p) && p.name.getText(s) === 'where') filter = true;
        const w = filter && (written(node.initializer) ?? (ts.isCallExpression(node.initializer) && node.initializer.arguments.map(written).find(Boolean)));
        if (w) say(node, 'where.' + node.name.getText(s), w);
      } else if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) {
        // SQL: name = 'X' · name ILIKE '%x%'
        const m = node.getText(s).match(/\b(?:"?\w+"?\.)?"?(name|title|description|label|notes|reason)"?\s*(=|ILIKE|LIKE|~\*?|IN\s*\()\s*'[^']+'/i);
        if (m) say(node, 'SQL ' + m[1], m[0]);
      }
      ts.forEachChild(node, visit);
    };
    visit(s);
  }
}
console.error(read + ' archivos leídos');
