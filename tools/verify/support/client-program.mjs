/**
 * El programa de una aplicación cliente, compilado con TypeScript, y lo que los controles necesitan de él:
 * el valor de una dirección escrita con variables y constantes, y la lista de sus llamadas a la API.
 */
import path from 'node:path';
import { PLACE, lineOf, segments, uniq } from './api-routes.mjs';

/**
 * @param {string} root raíz del repositorio
 * @param {typeof import('typescript')} ts
 * @param {string} app carpeta de la aplicación, relativa a la raíz
 * @param {import('typescript').CompilerOptions} options opciones que añadir a las de la aplicación
 */
export function openClient(root, ts, app = 'apps/core/client-web', options = {}) {
  const CLIENT_DIR = path.join(root, app);
  const CLIENT = path.join(CLIENT_DIR, 'src/app');
  const rel = (f) => path.relative(root, f);

  const configPath = path.join(CLIENT_DIR, 'tsconfig.app.json');
  const parsed = ts.parseJsonConfigFileContent(
    ts.readConfigFile(configPath, ts.sys.readFile).config,
    ts.sys,
    CLIENT_DIR,
  );
  const program = ts.createProgram({
    rootNames: parsed.fileNames,
    options: { ...parsed.options, noEmit: true, skipLibCheck: true, ...options },
  });
  const checker = program.getTypeChecker();
  const inClient = (sf) =>
    sf && !sf.isDeclarationFile && !sf.fileName.includes('/node_modules/');

  function symbolOf(node) {
    let s = checker.getSymbolAtLocation(node);
    if (s && s.flags & ts.SymbolFlags.Alias) s = checker.getAliasedSymbol(s);
    return s;
  }
  const product = (a, b) => {
    const out = [];
    for (const x of a)
      for (const y of b) {
        out.push(x + y);
        if (out.length >= 12) return out;
      }
    return out;
  };

  function returnExpression(decl) {
    const body = decl.body;
    if (!body) return null;
    if (!ts.isBlock(body)) return body;
    const returns = [];
    const visit = (n) => {
      if (ts.isReturnStatement(n) && n.expression) returns.push(n.expression);
      if (!ts.isFunctionLike(n)) ts.forEachChild(n, visit);
    };
    body.statements.forEach(visit);
    return returns.length === 1 ? returns[0] : null;
  }

  /** Valor (o valores posibles) de una expresión de texto; lo que no se conoce queda como PLACE. */
  function evalStr(expr, env, depth = 0) {
    if (!expr || depth > 14) return [PLACE];
    if (ts.isStringLiteralLike(expr) || ts.isNumericLiteral(expr))
      return [expr.text];
    if (ts.isTemplateExpression(expr)) {
      let acc = [expr.head.text];
      for (const span of expr.templateSpans)
        acc = product(product(acc, evalStr(span.expression, env, depth + 1)), [
          span.literal.text,
        ]);
      return acc;
    }
    if (
      ts.isParenthesizedExpression(expr) ||
      ts.isAsExpression(expr) ||
      ts.isNonNullExpression(expr) ||
      ts.isSatisfiesExpression?.(expr)
    )
      return evalStr(expr.expression, env, depth + 1);
    if (ts.isBinaryExpression(expr)) {
      if (expr.operatorToken.kind === ts.SyntaxKind.PlusToken)
        return product(
          evalStr(expr.left, env, depth + 1),
          evalStr(expr.right, env, depth + 1),
        );
      if (
        [
          ts.SyntaxKind.QuestionQuestionToken,
          ts.SyntaxKind.BarBarToken,
        ].includes(expr.operatorToken.kind)
      ) {
        const both = uniq([
          ...evalStr(expr.left, env, depth + 1),
          ...evalStr(expr.right, env, depth + 1),
        ]);
        return both.length > 1 ? both.filter((v) => v !== '') : both;
      }
      return [PLACE];
    }
    if (ts.isConditionalExpression(expr))
      return uniq([
        ...evalStr(expr.whenTrue, env, depth + 1),
        ...evalStr(expr.whenFalse, env, depth + 1),
      ]);
    if (
      ts.isPropertyAccessExpression(expr) &&
      expr.name.text === 'apiUrl' &&
      expr.expression.getText() === 'environment'
    )
      return [''];
    if (ts.isIdentifier(expr) || ts.isPropertyAccessExpression(expr)) {
      const s = symbolOf(ts.isIdentifier(expr) ? expr : expr.name);
      if (!s) return [PLACE];
      if (env.has(s)) return env.get(s);
      const d = s.valueDeclaration;
      if (!d) return [PLACE];
      if (
        (ts.isVariableDeclaration(d) ||
          ts.isPropertyDeclaration(d) ||
          ts.isPropertyAssignment(d)) &&
        d.initializer
      ) {
        if (
          ts.isPropertyAccessExpression(expr) &&
          s.name === 'apiUrl' &&
          ts.isPropertyAssignment(d)
        )
          return [''];
        return evalStr(d.initializer, env, depth + 1);
      }
      if (ts.isGetAccessorDeclaration(d)) {
        const r = returnExpression(d);
        return r ? evalStr(r, env, depth + 1) : [PLACE];
      }
      return [PLACE];
    }
    if (ts.isCallExpression(expr)) {
      const name = ts.isPropertyAccessExpression(expr.expression)
        ? expr.expression.name.text
        : expr.expression.getText();
      if (name === 'encodeURIComponent' || name === 'String')
        return evalStr(expr.arguments[0], env, depth + 1);
      const decl = checker.getResolvedSignature(expr)?.declaration;
      if (decl && inClient(decl.getSourceFile()) && ts.isFunctionLike(decl)) {
        const r = returnExpression(decl);
        if (r) return evalStr(r, bindArgs(decl, expr, env, depth), depth + 1);
      }
    }
    return [PLACE];
  }
  function bindArgs(decl, call, env, depth = 0) {
    const next = new Map();
    decl.parameters?.forEach((p, i) => {
      const s = checker.getSymbolAtLocation(p.name);
      if (!s) return;
      const arg = call.arguments[i] ?? p.initializer;
      const v = arg ? evalStr(arg, env, depth + 1) : [PLACE];
      if (v.some((x) => x !== PLACE)) next.set(s, v);
    });
    return next;
  }

  const isHttpClient = (decl) =>
    Boolean(decl) &&
    decl.getSourceFile().fileName.includes('/@angular/common/') &&
    ts.isClassDeclaration(decl.parent) &&
    decl.parent.name?.text === 'HttpClient';

  /**
   * Cada llamada a la API que escribe la aplicación, con las direcciones que puede tomar. `node` es la
   * expresión, para quien necesite mirar alrededor.
   */
  function httpCalls() {
    const calls = [];
    for (const sf of program.getSourceFiles()) {
      if (
        !inClient(sf) ||
        !sf.fileName.startsWith(CLIENT) ||
        sf.fileName.endsWith('.spec.ts')
      )
        continue;
      const visit = (n) => {
        if (
          ts.isCallExpression(n) &&
          ts.isPropertyAccessExpression(n.expression) &&
          ['get', 'post', 'put', 'patch', 'delete'].includes(
            n.expression.name.text,
          ) &&
          isHttpClient(checker.getResolvedSignature(n)?.declaration)
        ) {
          const urls = evalStr(n.arguments[0], new Map()).filter(
            (u) =>
              segments(u).some((x) => x !== PLACE) &&
              !/^https?:|^\/?assets|\.json$/.test(u),
          );
          if (urls.length) {
            let method = n.parent;
            while (
              method &&
              !ts.isMethodDeclaration(method) &&
              !ts.isPropertyDeclaration(method)
            )
              method = method.parent;
            calls.push({
              verb: n.expression.name.text.toUpperCase(),
              urls,
              method: method?.name?.getText() ?? '',
              file: rel(sf.fileName),
              line: lineOf(sf, n),
              node: n,
            });
          }
        }
        ts.forEachChild(n, visit);
      };
      visit(sf);
    }
    return calls;
  }

  return { program, checker, inClient, symbolOf, product, evalStr, bindArgs, isHttpClient, httpCalls };
}
