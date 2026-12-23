/**
 * Lo que cada pantalla del cliente ofrece, frente al permiso que exige la API (hallazgo V-06).
 *
 * Lo usan el control `tools/verify/screen-permissions.mjs` y la herramienta de la auditoría que genera
 * los anexos. Recibe la raíz del repositorio y las pantallas de `client-screens.mjs`; devuelve datos y no
 * escribe nada.
 *
 * No busca palabras: sigue el código.
 *
 *  1. API: lee cada `@Controller` y cada ruta con su `@HasPermission(...)` (TypeScript AST) y arma la
 *     tabla «verbo + ruta → permisos».
 *  2. Cliente: compila el programa del cliente con TypeScript. Para cada manejador de una plantilla
 *     sigue las llamadas (`this.x()` → servicio → `HttpClient.post/put/patch/delete`), evalúa la URL y
 *     la empareja con la tabla de la API. Las navegaciones se emparejan con la ruta del cliente —un
 *     `…/new` que cae en la ruta de un registro pide su permiso de edición—, y los enlaces a otra
 *     aplicación de la casa (la caja), con el permiso de entrar en ella.
 *  3. Plantillas: las lee con el compilador de Angular (`parseTemplate`), entra en los componentes
 *     hijos y arrastra las condiciones que rodean a cada elemento. Cuentan como protección las
 *     directivas del proyecto (`*appHasPermission`, `appRequires`, `appCanOpen`, `a[listActions]`,
 *     `appRecordLink`, `appEditOnly`, `appEditLock`), el modo de solo lectura del marco de los borradores, y
 *     cualquier condición,
 *     `[disabled]` o `[hidden]` que dependa de `hasPermissions(...)`, de `ScreenAccess.canEdit` o del
 *     `canEdit` del panel de Ajustes.
 *     Las acciones declaradas como datos —menús contextuales y barras de documento— se leen de su
 *     objeto (`permission`, `run`); las de un `*.actions.ts` se siguen hasta el método de la página que
 *     las ejecuta (`steps[action]`).
 *  4. Resultado: una acción se da por «ofrecida sin permiso» si no tiene protección y ninguna de las
 *     operaciones a las que llega se puede hacer con el permiso que pide la pantalla para abrirse.
 *
 * Es conservador: si la acción puede terminar en una operación permitida, no se cuenta. Lo que no se
 * pudo emparejar con la API se lista aparte y tampoco se cuenta.
 */
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const PLACE = '\u0001';
const AUTH = 'authenticated';
/** «La persona puede cambiar esta pantalla»: se traduce al permiso de edición que declara cada una. */
const SCREEN_EDIT = 'screen:canEdit';
const SETTINGS_EDIT = 'settings:canEdit';
/** Marca de una condición que depende de una entrada del componente. */
const INPUT = 'input:';
const uniq = (list) => [...new Set(list)];

/**
 * @param {string} root raíz del repositorio
 * @param {ReturnType<import('./client-screens.mjs').readClientScreens>} inventory
 * @param {{ graph?: boolean }} options `graph` añade el grafo de navegación y la API sin pantalla
 */
export async function analyseScreenActions(root, inventory, options = {}) {
  const require = createRequire(path.join(root, 'package.json'));
  const ts = require('typescript');
  const ng = await import(
    pathToFileURL(
      path.join(root, 'node_modules/@angular/compiler/fesm2022/compiler.mjs'),
    ).href
  );

  const API = path.join(root, 'apps/backend/api/src/app');
  const CLIENT_DIR = path.join(root, 'apps/core/client-web');
  const CLIENT = path.join(CLIENT_DIR, 'src/app');
  const rel = (f) => path.relative(root, f);

  function* walkFiles(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) yield* walkFiles(full);
      else yield full;
    }
  }
  const lineOf = (sf, node) =>
    sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

  // ---------------------------------------------------------------- 1. Tabla de la API

  const permissionValues = new Map();
  for (const file of [
    ...walkFiles(path.join(API, 'shared/permissions')),
    path.join(API, 'security/platform-permissions.ts'),
  ]) {
    if (!file.endsWith('.ts') || file.endsWith('.spec.ts')) continue;
    const sf = ts.createSourceFile(
      file,
      fs.readFileSync(file, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    );
    const visit = (node) => {
      if (
        ts.isPropertyAssignment(node) &&
        ts.isStringLiteralLike(node.initializer) &&
        (ts.isIdentifier(node.name) || ts.isStringLiteralLike(node.name))
      ) {
        permissionValues.set(node.name.text, node.initializer.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }

  function decorators(node) {
    return (ts.getDecorators(node) ?? []).map((d) => {
      const call = ts.isCallExpression(d.expression) ? d.expression : null;
      return {
        name: (call ? call.expression : d.expression).getText(),
        args: call ? [...call.arguments] : [],
      };
    });
  }
  function pathsOf(arg) {
    if (!arg) return [''];
    if (ts.isStringLiteralLike(arg)) return [arg.text];
    if (ts.isArrayLiteralExpression(arg)) return arg.elements.flatMap(pathsOf);
    if (ts.isObjectLiteralExpression(arg)) {
      const p = arg.properties.find(
        (x) => ts.isPropertyAssignment(x) && x.name.getText() === 'path',
      );
      return p ? pathsOf(p.initializer) : [''];
    }
    return [''];
  }
  function permissionsOf(decos) {
    const has = decos.filter((d) =>
      [
        'HasPermission',
        'CheckPermissions',
        'RequiresPlatformPermission',
      ].includes(d.name),
    );
    if (has.length) {
      return has.flatMap((d) =>
        d.args.map((a) => {
          if (ts.isPropertyAccessExpression(a))
            return permissionValues.get(a.name.text) ?? `?${a.getText()}`;
          if (ts.isStringLiteralLike(a)) return a.text;
          return `policy:${a.getText()}`;
        }),
      );
    }
    if (
      decos.some((d) =>
        ['AuthenticatedOnly', 'Public', 'AllowAnonymous'].includes(d.name),
      )
    )
      return [AUTH];
    return null;
  }
  const segments = (p) => p.split('?')[0].split('/').filter(Boolean);

  const endpoints = [];
  for (const file of walkFiles(API)) {
    if (!file.endsWith('.ts') || file.endsWith('.spec.ts')) continue;
    const text = fs.readFileSync(file, 'utf8');
    if (!text.includes('@Controller(')) continue;
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const visit = (node) => {
      if (ts.isClassDeclaration(node)) {
        const classDecos = decorators(node);
        const ctrl = classDecos.find((d) => d.name === 'Controller');
        if (ctrl) {
          const bases = pathsOf(ctrl.args[0]);
          const classPerms = permissionsOf(classDecos);
          for (const member of node.members) {
            if (!ts.isMethodDeclaration(member)) continue;
            const decos = decorators(member);
            for (const verb of [
              'Get',
              'Post',
              'Put',
              'Patch',
              'Delete',
              'All',
            ]) {
              for (const d of decos.filter((x) => x.name === verb)) {
                const perms = permissionsOf(decos) ??
                  classPerms ?? ['?sin-declarar'];
                for (const base of bases)
                  for (const sub of pathsOf(d.args[0])) {
                    endpoints.push({
                      verb: verb.toUpperCase(),
                      path: '/' + segments(`${base}/${sub}`).join('/'),
                      perms,
                      file: rel(file),
                      line: lineOf(sf, member.name),
                    });
                  }
              }
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }

  function matchEndpoint(verb, url) {
    const all = segments(url);
    // Una base que no se pudo evaluar (`${base}/auth/...`) no impide reconocer el resto de la ruta.
    if (all.length > 1 && all[0] === PLACE)
      return matchSegments(verb, all.slice(1));
    return matchSegments(verb, all);
  }
  function matchSegments(verb, want) {
    let best = [];
    let bestScore = -1;
    for (const e of endpoints) {
      if (e.verb !== verb && e.verb !== 'ALL') continue;
      const have = segments(e.path);
      if (have.length !== want.length) continue;
      let score = 0;
      let ok = true;
      for (let i = 0; i < have.length; i++) {
        const dyn = want[i].includes(PLACE);
        const param = have[i].startsWith(':');
        if (!dyn && !param && want[i] === have[i]) score += 3;
        else if (dyn && param) score += 3;
        else if (!dyn && param) score += 1;
        else if (dyn && !param) score += want[i] === PLACE ? 0 : 1;
        else {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      if (score > bestScore) {
        best = [e];
        bestScore = score;
      } else if (score === bestScore) best.push(e);
    }
    return best;
  }

  // ---------------------------------------------------------------- 2. Programa del cliente

  const configPath = path.join(CLIENT_DIR, 'tsconfig.app.json');
  const parsed = ts.parseJsonConfigFileContent(
    ts.readConfigFile(configPath, ts.sys.readFile).config,
    ts.sys,
    CLIENT_DIR,
  );
  const program = ts.createProgram({
    rootNames: parsed.fileNames,
    options: { ...parsed.options, noEmit: true, skipLibCheck: true },
  });
  const checker = program.getTypeChecker();
  const inClient = (sf) =>
    sf && !sf.isDeclarationFile && !sf.fileName.includes('/node_modules/');

  const clientRoutes = inventory.modulos.flatMap((m) =>
    m.rutas.map((r) => ({
      path: r.path,
      perm:
        !r.permission ||
        r.permission === 'AUTHENTICATED_ONLY' ||
        r.permission === AUTH
          ? AUTH
          : r.permission,
      also: r.alsoNeeds ?? [],
      edit: r.editPermission ?? null,
    })),
  );
  /**
   * Lo que hace falta para seguir un enlace a una pantalla del cliente. `/datasheets/new` caía en la ruta
   * `/datasheets/:id`, que se abre para mirar: el enlace pasaba por bueno y al guardar la API rechazaba.
   */
  function needOf(url, r) {
    const creates =
      segments(url).at(-1) === 'new' && segments(r.path).at(-1).startsWith(':');
    return creates && r.edit
      ? { op: `crear en ${r.path}`, perms: [r.edit, ...r.also] }
      : { op: `abrir ${r.path}`, perms: [r.perm, ...r.also] };
  }
  /**
   * Las otras aplicaciones de la casa, por la constante que guarda su dirección. Un enlace a una de ellas
   * es un `href`, no una ruta, y nadie miraba si la persona puede entrar allí.
   */
  const APPLICATIONS = new Map([
    [
      'POS_URL',
      [
        { op: 'abrir la caja', perms: ['pos:view'] },
        { op: 'vender en la caja', perms: ['pos:operate'] },
      ],
    ],
  ]);
  function matchRoute(url) {
    const want = segments(url);
    let best = null;
    let bestScore = -1;
    for (const r of clientRoutes) {
      const have = segments(r.path);
      if (have.length !== want.length) continue;
      let score = 0;
      let ok = true;
      for (let i = 0; i < have.length; i++) {
        const dyn = want[i].includes(PLACE);
        const param = have[i].startsWith(':');
        if (!dyn && !param && have[i] === want[i]) score += 3;
        else if (dyn && param) score += 2;
        else if (!dyn && param) score += 1;
        else {
          ok = false;
          break;
        }
      }
      if (ok && score > bestScore) {
        best = r;
        bestScore = score;
      }
    }
    return best;
  }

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
  function navTargets(call, name, env) {
    let first = call.arguments[0];
    if (!first) return [];
    for (let i = 0; i < 3 && ts.isIdentifier(first); i++) {
      const init = symbolOf(first)?.valueDeclaration?.initializer;
      if (!init) break;
      first = init;
    }
    if (ts.isConditionalExpression(first))
      return [first.whenTrue, first.whenFalse].flatMap((x) =>
        ts.isArrayLiteralExpression(x) ? navArray(x, env) : [],
      );
    const extras = call.arguments[1];
    if (extras && /relativeTo/.test(extras.getText())) return [];
    if (name === 'navigateByUrl')
      return evalStr(first, env).filter((u) => u !== PLACE);
    return ts.isArrayLiteralExpression(first) ? navArray(first, env) : [];
  }
  function navArray(list, env) {
    let acc = [''];
    for (const el of list.elements) {
      if (ts.isObjectLiteralExpression(el) || ts.isSpreadElement(el)) return [];
      acc = product(
        acc,
        evalStr(el, env).map((v) => '/' + v),
      );
    }
    return acc.filter((u) => segments(u).some((x) => x !== PLACE));
  }

  const isHttpClient = (decl) =>
    Boolean(decl) &&
    decl.getSourceFile().fileName.includes('/@angular/common/') &&
    ts.isClassDeclaration(decl.parent) &&
    decl.parent.name?.text === 'HttpClient';

  /** `{ permission, run }`: una acción declarada como datos, con el permiso que pide. */
  function isDeclaredAction(n) {
    if (!ts.isObjectLiteralExpression(n)) return false;
    const names = n.properties.map((p) => p.name?.getText());
    return names.includes('permission') && names.includes('run');
  }

  /** Operaciones a las que se llega desde un nodo: HTTP, navegaciones y señales propias que cambia. */
  const effectMemo = new Map();
  function effects(node, env = new Map(), stack = new Set(), depth = 0) {
    const out = {
      http: new Map(),
      nav: new Set(),
      signals: new Set(),
      later: new Set(),
      asks: false,
    };
    const merge = (other) => {
      out.asks ||= other.asks;
      other.http.forEach((v, k) => out.http.set(k, v));
      other.nav.forEach((v) => out.nav.add(v));
      other.signals.forEach((v) => out.signals.add(v));
      other.later.forEach((v) => out.later.add(v));
    };
    const known = (e) => {
      const v = evalStr(e, env);
      return v.length === 1 && !v[0].includes(PLACE) ? v[0] : null;
    };
    let inSubscribe = 0;
    const visit = (n) => {
      // Un objeto con su propio `permission` y su `run` es otra acción, y se mide aparte.
      if (n !== node && isDeclaredAction(n)) return;
      // Una rama que depende de un argumento conocido se resuelve: `handleAction('edit', …)` no hace lo de 'delete'.
      if (ts.isSwitchStatement(n)) {
        const v = known(n.expression);
        if (v !== null) {
          const clauses = n.caseBlock.clauses;
          let at = clauses.findIndex(
            (c) => ts.isCaseClause(c) && known(c.expression) === v,
          );
          if (at < 0) at = clauses.findIndex((c) => ts.isDefaultClause(c));
          for (let i = at; i >= 0 && i < clauses.length; i++) {
            clauses[i].statements.forEach(visit);
            if (
              clauses[i].statements.some(
                (x) => ts.isBreakStatement(x) || ts.isReturnStatement(x),
              )
            )
              break;
          }
          return;
        }
      }
      if (
        ts.isIfStatement(n) &&
        ts.isBinaryExpression(n.expression) &&
        [
          ts.SyntaxKind.EqualsEqualsEqualsToken,
          ts.SyntaxKind.ExclamationEqualsEqualsToken,
        ].includes(n.expression.operatorToken.kind)
      ) {
        const a = known(n.expression.left);
        const b = known(n.expression.right);
        if (a !== null && b !== null) {
          const yes =
            (a === b) ===
            (n.expression.operatorToken.kind ===
              ts.SyntaxKind.EqualsEqualsEqualsToken);
          if (yes) visit(n.thenStatement);
          else if (n.elseStatement) visit(n.elseStatement);
          return;
        }
      }
      // `if (this.readOnly()) return;` con un permiso detrás: a quien no lo tiene no le pasa nada de lo que sigue.
      if (ts.isBlock(n)) {
        for (const st of n.statements) {
          const exits =
            ts.isIfStatement(st) &&
            !st.elseStatement &&
            (ts.isReturnStatement(st.thenStatement) ||
              (ts.isBlock(st.thenStatement) &&
                st.thenStatement.statements.length > 0 &&
                ts.isReturnStatement(st.thenStatement.statements.at(-1))));
          if (
            exits &&
            permissionDeps({ parent: null, body: st.expression, kind: 0 })
              .length
          )
            return;
          visit(st);
        }
        return;
      }
      // Una función guardada como dato (autoguardado, menú) no se ejecuta con este clic.
      if (
        (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) &&
        !ts.isCallOrNewExpression(n.parent)
      ) {
        const holder = ts.isPropertyAssignment(n.parent)
          ? n.parent.parent.parent
          : null;
        if (!holder || !ts.isCallExpression(holder)) return;
      }
      if (ts.isNewExpression(n) && n.expression.getText() !== 'Promise') return;
      if (ts.isCallExpression(n)) {
        const callee = n.expression;
        const name = ts.isPropertyAccessExpression(callee)
          ? callee.name.text
          : ts.isIdentifier(callee)
            ? callee.text
            : '';
        const decl = checker.getResolvedSignature(n)?.declaration;
        const file = decl?.getSourceFile().fileName ?? '';
        const owner =
          decl?.parent && ts.isClassDeclaration(decl.parent)
            ? decl.parent.name?.text
            : '';
        // Pregunta antes de seguir: el diálogo del producto, el borrado seguro o una ventana propia.
        if (
          (owner === 'DialogService' && name !== 'alert') ||
          (owner === 'SafeDeleteService' && name === 'run') ||
          (/(Modal|Dialog)Service$/.test(owner ?? '') && name === 'open')
        )
          out.asks = true;
        if (
          (owner === 'NavigationActionsService' && name === 'open') ||
          (owner === 'DocumentIntentService' && name === 'request')
        ) {
          evalStr(n.arguments[0], env)
            .filter((u) => u.startsWith('/'))
            .forEach((u) => out.nav.add(u.split('?')[0]));
          return;
        }
        if (
          name === 'openTab' &&
          n.arguments[0] &&
          ts.isObjectLiteralExpression(n.arguments[0])
        ) {
          const route = n.arguments[0].properties.find(
            (p) => ts.isPropertyAssignment(p) && p.name.getText() === 'route',
          );
          if (route) {
            evalStr(route.initializer, env)
              .filter((u) => u.startsWith('/'))
              .forEach((u) => out.nav.add(u.split('?')[0]));
            return;
          }
        }
        if (name === 'subscribe') {
          ts.forEachChild(callee, visit);
          inSubscribe++;
          n.arguments.forEach(visit);
          inSubscribe--;
          return;
        }
        if (
          isHttpClient(decl) &&
          ['get', 'post', 'put', 'patch', 'delete', 'request'].includes(name)
        ) {
          const verb =
            name === 'request'
              ? evalStr(n.arguments[0], env)[0]
              : name.toUpperCase();
          for (const url of evalStr(
            n.arguments[name === 'request' ? 1 : 0],
            env,
          ))
            out.http.set(`${verb} ${url}`, {
              verb,
              url,
              file: rel(n.getSourceFile().fileName),
              line: lineOf(n.getSourceFile(), n),
            });
        } else if (
          file.includes('/@angular/router/') &&
          ['navigate', 'navigateByUrl'].includes(name)
        ) {
          navTargets(n, name, env).forEach((u) => out.nav.add(u));
        } else if (
          file.includes('/@angular/core/') &&
          ['set', 'update'].includes(name) &&
          ts.isPropertyAccessExpression(callee) &&
          ts.isPropertyAccessExpression(callee.expression) &&
          callee.expression.expression.kind === ts.SyntaxKind.ThisKeyword
        ) {
          const v = n.arguments[0]?.getText() ?? '';
          // Lo que se pone al recibir una respuesta es carga de datos, no «abrir un editor».
          if (!['null', 'false', 'undefined', "''", '0'].includes(v))
            (inSubscribe ? out.later : out.signals).add(
              callee.expression.name.text,
            );
        } else if (name === 'fetch' && !inClient(decl?.getSourceFile())) {
          const m = /method:\s*'(\w+)'/.exec(n.arguments[1]?.getText() ?? '');
          for (const url of evalStr(n.arguments[0], env))
            out.http.set(`${m?.[1] ?? 'GET'} ${url}`, {
              verb: m?.[1] ?? 'GET',
              url,
              file: rel(n.getSourceFile().fileName),
              line: lineOf(n.getSourceFile(), n),
            });
        } else if (
          decl &&
          inClient(decl.getSourceFile()) &&
          ts.isFunctionLike(decl) &&
          decl.body &&
          !stack.has(decl) &&
          depth < 14
        ) {
          const next = bindArgs(decl, n, env);
          const key = [...next.entries()]
            .map(([s, v]) => `${s.name}=${v.join('|')}`)
            .join('&');
          let memo = effectMemo.get(decl);
          if (!memo) effectMemo.set(decl, (memo = new Map()));
          let res = memo.get(key);
          if (!res) {
            res = effects(
              decl.body,
              next,
              new Set([...stack, decl]),
              depth + 1,
            );
            if (stack.size === 0) memo.set(key, res);
          }
          // Las señales solo interesan si son del mismo componente (this.x.set en su propia clase).
          const own =
            ts.isPropertyAccessExpression(callee) &&
            callee.expression.kind === ts.SyntaxKind.ThisKeyword;
          if (!own) merge({ ...res, signals: new Set(), later: new Set() });
          else if (inSubscribe)
            merge({
              ...res,
              signals: new Set(),
              later: new Set([...res.signals, ...res.later]),
            });
          else merge(res);
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(node);
    return out;
  }

  // ---------------------------------------------------------------- Componentes

  const components = new Map(); // archivo sin extensión → datos
  const bySelector = new Map();
  for (const sf of program.getSourceFiles()) {
    if (!inClient(sf) || !sf.fileName.startsWith(CLIENT)) continue;
    const visit = (node) => {
      if (ts.isClassDeclaration(node) && node.name) {
        const comp = decorators(node).find((d) => d.name === 'Component');
        const meta = comp?.args[0];
        if (meta && ts.isObjectLiteralExpression(meta)) {
          const prop = (n) =>
            meta.properties.find(
              (p) => ts.isPropertyAssignment(p) && p.name.getText() === n,
            )?.initializer;
          const selector = prop('selector')?.text ?? '';
          const url = prop('templateUrl')?.text;
          const inline = prop('template');
          let template = null;
          let templateFile = sf.fileName;
          let offset = 0;
          if (url) {
            templateFile = path.join(path.dirname(sf.fileName), url);
            template = fs.existsSync(templateFile)
              ? fs.readFileSync(templateFile, 'utf8')
              : null;
          } else if (inline && ts.isStringLiteralLike(inline)) {
            template = inline.text;
            offset = lineOf(sf, inline) - 1;
          }
          const info = {
            name: node.name.text,
            file: sf.fileName,
            node,
            selector,
            imports: prop('imports') ?? null,
            template,
            templateFile,
            offset,
          };
          components.set(
            path.relative(CLIENT, sf.fileName).replace(/\.ts$/, '') +
              '#' +
              info.name,
            info,
          );
          for (const s of selector.split(',').map((x) => x.trim()))
            if (/^[a-z][\w-]*$/.test(s)) bySelector.set(s, info);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  const instanceType = (cls) =>
    checker.getDeclaredTypeOfSymbol(checker.getSymbolAtLocation(cls.name));

  function resolveChain(cls, chain) {
    let type = instanceType(cls);
    let symbol = null;
    for (const name of chain) {
      symbol = type ? checker.getPropertyOfType(type, name) : null;
      if (!symbol) return null;
      type = checker.getTypeOfSymbolAtLocation(symbol, cls);
    }
    return symbol;
  }

  // ---------------------------------------------------------------- Permisos en el cliente

  /** Permisos de los que depende una declaración (vacío = no depende). '*' = depende sin texto literal. */
  const dependMemo = new Map();
  const holders = new Map();
  /** Una condición suelta se trata como el cuerpo de una función, para medir de qué permisos depende. */
  const conditionHolder = (expression) => {
    if (!holders.has(expression))
      holders.set(expression, { kind: -1, body: expression });
    return holders.get(expression);
  };
  function permissionDeps(decl, depth = 0) {
    if (!decl || depth > 8) return [];
    if (decl.kind === 0) decl = conditionHolder(decl.body);
    if (dependMemo.has(decl)) return dependMemo.get(decl);
    dependMemo.set(decl, []);
    const found = new Set();
    const target =
      ts.isPropertyDeclaration(decl) || ts.isVariableDeclaration(decl)
        ? decl.initializer
        : decl.body;
    const visit = (n) => {
      if (ts.isCallExpression(n)) {
        const callee = n.expression;
        const name = ts.isPropertyAccessExpression(callee)
          ? callee.name.text
          : ts.isIdentifier(callee)
            ? callee.text
            : '';
        if (['hasPermissions', 'hasPermission', 'canAccess'].includes(name)) {
          const lits = [];
          const grab = (x) => {
            if (ts.isStringLiteralLike(x)) lits.push(x.text);
            ts.forEachChild(x, grab);
          };
          n.arguments.forEach(grab);
          (lits.length ? lits : ['*']).forEach((l) => found.add(l));
        }
        if (
          ['has', 'includes'].includes(name) &&
          n.arguments[0] &&
          ts.isStringLiteralLike(n.arguments[0]) &&
          /^[a-z_]+(:[a-z_]+)+$/.test(n.arguments[0].text)
        )
          found.add(n.arguments[0].text);
      }
      if (ts.isPropertyAccessExpression(n)) {
        const s = checker.getSymbolAtLocation(n.name);
        const d = s?.valueDeclaration;
        if (d && inClient(d.getSourceFile())) {
          const owner =
            d.parent && ts.isClassDeclaration(d.parent)
              ? d.parent.name?.text
              : '';
          if (owner === 'SettingsShellService' && s.name === 'canEdit')
            found.add(SETTINGS_EDIT);
          else if (owner === 'ScreenAccess' && s.name === 'canEdit')
            found.add(SCREEN_EDIT);
          // Una entrada vale lo que le pase el padre (`[canCompose]="…"`): se resuelve al leer la plantilla.
          else if (
            ts.isPropertyDeclaration(d) &&
            /^input\b/.test(d.initializer?.getText() ?? '')
          )
            found.add(INPUT + s.name);
          else if (
            (ts.isPropertyDeclaration(d) ||
              ts.isGetAccessorDeclaration(d) ||
              ts.isMethodDeclaration(d)) &&
            !/^(AuthService|TranslateService|NotificationService)$/.test(
              owner ?? '',
            )
          )
            permissionDeps(d, depth + 1).forEach((p) => found.add(p));
        }
      }
      ts.forEachChild(n, visit);
    };
    if (target) visit(target);
    const list = [...found];
    dependMemo.set(decl, list);
    return list;
  }

  // ---------------------------------------------------------------- 3. Plantillas

  const catalogue = {};
  for (const name of ['es.json', 'es.core.json']) {
    const file = path.join(CLIENT_DIR, 'src/assets/i18n', name);
    if (fs.existsSync(file))
      Object.assign(catalogue, JSON.parse(fs.readFileSync(file, 'utf8')));
  }
  const tr = (key) =>
    typeof catalogue[key] === 'string'
      ? catalogue[key]
      : key
          .split('.')
          .reduce(
            (o, k) => (o && typeof o === 'object' ? o[k] : undefined),
            catalogue,
          );

  function visitAst(node, fn) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach((n) => visitAst(n, fn));
      return;
    }
    if (!(node instanceof ng.AST)) return;
    fn(node);
    for (const key of Object.keys(node)) {
      if (
        [
          'span',
          'sourceSpan',
          'nameSpan',
          'keySpan',
          'parsedSpan',
          'location',
          'errors',
        ].includes(key)
      )
        continue;
      const v = node[key];
      if (v && typeof v === 'object') visitAst(v, fn);
    }
  }
  function chainOf(node) {
    if (node instanceof ng.NonNullAssert) return chainOf(node.expression);
    if (node instanceof ng.Call || node instanceof ng.SafeCall)
      return chainOf(node.receiver);
    if (
      node instanceof ng.PropertyRead ||
      node instanceof ng.SafePropertyRead
    ) {
      if (
        node.receiver instanceof ng.ImplicitReceiver ||
        node.receiver instanceof ng.ThisReceiver
      )
        return [node.name];
      const up = chainOf(node.receiver);
      return up ? [...up, node.name] : null;
    }
    return null;
  }
  const unwrap = (ast) => (ast instanceof ng.ASTWithSource ? ast.ast : ast);

  /** Permisos que intervienen en una expresión de plantilla y si la expresión deja pasar a quien los tiene. */
  function exprPermissions(ast, comp, childFlags) {
    const perms = new Set();
    let inverse = false;
    const visit = (node, negated) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        node.forEach((n) => visit(n, negated));
        return;
      }
      if (!(node instanceof ng.AST)) return;
      if (node instanceof ng.PrefixNot) {
        visit(node.expression, !negated);
        return;
      }
      const chain = chainOf(node);
      if (chain) {
        let deps = [];
        if (chain.length === 1 && childFlags.has(chain[0]))
          deps = childFlags.get(chain[0]);
        else {
          const name = chain[chain.length - 1];
          if (['hasPermissions', 'hasPermission'].includes(name)) {
            visitAst(node, (x) => {
              if (
                x instanceof ng.LiteralPrimitive &&
                typeof x.value === 'string'
              )
                deps.push(x.value);
            });
            if (!deps.length) deps = ['*'];
          } else {
            for (let i = 1; i <= chain.length && !deps.length; i++) {
              const s = resolveChain(comp.node, chain.slice(0, i));
              const d = s?.valueDeclaration;
              const owner =
                d?.parent && ts.isClassDeclaration(d.parent)
                  ? d.parent.name?.text
                  : '';
              if (owner === 'SettingsShellService' && s.name === 'canEdit')
                deps = [SETTINGS_EDIT];
              else if (owner === 'ScreenAccess' && s.name === 'canEdit')
                deps = [SCREEN_EDIT];
              else if (d && inClient(d.getSourceFile()))
                deps = permissionDeps(d);
            }
          }
        }
        deps = deps.flatMap((p) =>
          p.startsWith(INPUT)
            ? (childFlags.get(p.slice(INPUT.length)) ?? [])
            : [p],
        );
        if (deps.length) {
          deps.forEach((p) => perms.add(p));
          const readonlyLike = /read-?only|locked|denied/i.test(
            chain[chain.length - 1],
          );
          if (readonlyLike !== negated) inverse = true;
        }
      }
      if (node instanceof ng.Call || node instanceof ng.SafeCall) {
        visit(node.args, negated);
        if (!chain) visit(node.receiver, negated);
        return;
      }
      for (const key of Object.keys(node)) {
        if (
          [
            'span',
            'sourceSpan',
            'nameSpan',
            'keySpan',
            'location',
            'errors',
            'receiver',
            'expression',
          ].includes(key) &&
          !(key === 'expression' || (key === 'receiver' && !chain))
        )
          continue;
        const v = node[key];
        if (v && typeof v === 'object') visit(v, negated);
      }
    };
    visit(unwrap(ast), false);
    return {
      perms: [...perms],
      lets: perms.size > 0 && !inverse,
      inverse: perms.size > 0 && inverse,
    };
  }
  /** Señales y propiedades del componente que aparecen en una condición. */
  function memberNames(ast, comp) {
    const names = new Set();
    visitAst(unwrap(ast), (n) => {
      const c = chainOf(n);
      if (c && resolveChain(comp.node, [c[0]])) names.add(c[0]);
    });
    return [...names];
  }
  function linkValue(ast) {
    const node = unwrap(ast);
    const part = (n) => {
      if (n instanceof ng.LiteralPrimitive) return String(n.value ?? '');
      if (n instanceof ng.Binary && n.operation === '+')
        return part(n.left) + part(n.right);
      if (n instanceof ng.TemplateLiteral)
        return n.elements
          .map((e, i) => e.text + (n.expressions[i] ? PLACE : ''))
          .join('');
      if (n instanceof ng.Interpolation)
        return n.strings
          .map((s, i) => s + (i < n.expressions.length ? PLACE : ''))
          .join('');
      if (n instanceof ng.Conditional) return part(n.trueExp);
      return PLACE;
    };
    if (node instanceof ng.LiteralArray)
      return node.expressions
        .map((e) => '/' + part(e))
        .join('')
        .replace(/\/+/g, '/');
    const v = part(node);
    return v === PLACE ? null : v;
  }

  /** La aplicación a la que lleva un `[href]`, si su valor es una de las constantes de `APPLICATIONS`. */
  function applicationOf(inputs, comp) {
    const href = inputs.find((i) => i.name === 'href');
    const [name] = (href && chainOf(unwrap(href.value))) ?? [];
    const member =
      name && comp.node.members.find((m) => m.name?.getText() === name);
    const constant = member?.initializer?.getText();
    return APPLICATIONS.has(constant) ? constant : null;
  }

  /** Señales que la pantalla pone al arrancar (constructor, ngOnInit, efectos): no dependen de ningún clic. */
  function bootSignals(comp) {
    const out = new Set();
    for (const m of comp.node.members) {
      const body =
        ts.isConstructorDeclaration(m) ||
        (ts.isMethodDeclaration(m) &&
          /^ng(OnInit|AfterViewInit|OnChanges)$/.test(m.name.getText()))
          ? m.body
          : ts.isPropertyDeclaration(m) &&
              m.initializer &&
              /^(effect|toSignal)\(/.test(m.initializer.getText())
            ? m.initializer
            : null;
      if (!body) continue;
      const e = effects(body);
      e.signals.forEach((v) => out.add(v));
      e.later.forEach((v) => out.add(v));
    }
    return [...out];
  }

  function labelOf(element) {
    const keys = [];
    const literal = [];
    const fromAst = (ast) =>
      visitAst(unwrap(ast), (n) => {
        if (
          n instanceof ng.LiteralPrimitive &&
          typeof n.value === 'string' &&
          /^[\w-]+(\.[\w-]+)+$/.test(n.value)
        )
          keys.push(n.value);
      });
    const walk = (nodes) =>
      nodes.forEach((n) => {
        if (n instanceof ng.TmplAstBoundText) fromAst(n.value);
        else if (n instanceof ng.TmplAstText && n.value.trim())
          literal.push(n.value.trim());
        else if (n instanceof ng.TmplAstIfBlock)
          n.branches.forEach((b) => walk(b.children));
        else if (n.children) walk(n.children);
      });
    walk(element.children ?? []);
    if (!keys.length && !literal.length)
      for (const i of element.inputs ?? [])
        if (/aria-label|title|label/i.test(i.name)) fromAst(i.value);
    if (!keys.length && !literal.length)
      for (const a of element.attributes ?? [])
        if (/aria-label|title|label/i.test(a.name)) {
          if (/\./.test(a.value)) keys.push(a.value);
          else literal.push(a.value);
        }
    const text = uniq(keys)
      .map((k) => tr(k))
      .filter((v) => typeof v === 'string');
    // «Emitiendo…» y «Emitir» son el mismo botón: se nombra por lo que dice en reposo.
    const resting = text.find((t) => !t.trim().endsWith('…')) ?? text[0];
    return (resting ?? literal[0] ?? keys[0] ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 70);
  }

  const EVENTS = new Set([
    'click',
    'dblclick',
    'ngSubmit',
    'submit',
    'keydown.enter',
  ]);
  /**
   * Los que casi siempre solo mueven un valor en pantalla. Cuentan cuando guardan: un interruptor que
   * escribe en la API al cambiar es una acción como cualquier botón.
   */
  const VALUE_EVENTS = new Set([
    'change',
    'input',
    'blur',
    'focusout',
    'drop',
    'keydown.space',
    'ngModelChange',
  ]);

  /**
   * Atributos de protección que son texto suelto si el componente no importa su directiva: Angular no
   * avisa de un atributo que no conoce, y el botón queda a la vista de todos.
   */
  const GUARD_DIRECTIVES = {
    appRequires: 'CanOpenDirective',
    appCanOpen: 'CanOpenDirective',
    appEditOnly: 'EditOnlyDirective',
    appEditLock: 'EditLockDirective',
  };
  /** Las protecciones que quitan el elemento de la vista, y con él todo lo que contiene. */
  const HIDES = new Set([
    'appEditOnly',
    'appRequires',
    'appCanOpen',
    '[hidden]',
  ]);
  const unimported = new Map();

  /** Si el componente importa esa directiva, por su nombre o dentro de una lista (`...VX_LIST`). */
  function imports(comp, directive) {
    if (!comp.imported) {
      comp.imported = new Set();
      const collect = (n) => {
        if (ts.isIdentifier(n)) {
          comp.imported.add(n.text);
          if (n.parent && ts.isSpreadElement(n.parent)) {
            let symbol = symbolOf(n);
            if (symbol && symbol.flags & ts.SymbolFlags.Alias)
              symbol = checker.getAliasedSymbol(symbol);
            const list = symbol?.valueDeclaration?.initializer;
            if (list) ts.forEachChild(list, collect);
          }
        }
        ts.forEachChild(n, collect);
      };
      if (comp.imports) collect(comp.imports);
    }
    return comp.imported.has(directive);
  }

  /** Las entradas que un componente recibe con un texto fijo: `view="personal"`. */
  function literalInputs(attrs, inputs) {
    const fixed = new Map(attrs.map((a) => [a.name, a.value]));
    for (const i of inputs) {
      const v = unwrap(i.value);
      if (v instanceof ng.LiteralPrimitive && typeof v.value === 'string')
        fixed.set(i.name, v.value);
    }
    return fixed;
  }

  /**
   * `view() === 'company'` cuando se sabe con qué texto se abrió la vista: una misma página enseña una
   * mitad en un sitio y la otra en otro, y lo que no se dibuja no se ofrece. `null` si no se sabe.
   */
  function decided(ast, fixed) {
    const e = unwrap(ast);
    if (
      !fixed ||
      !(e instanceof ng.Binary) ||
      !['===', '!=='].includes(e.operation)
    )
      return null;
    const name = chainOf(unwrap(e.left))?.join('.');
    const value = unwrap(e.right);
    if (!fixed.has(name) || !(value instanceof ng.LiteralPrimitive))
      return null;
    return (fixed.get(name) === value.value) === (e.operation === '===');
  }

  function analysePage(page) {
    const actions = [];
    const seenChild = [];

    const visitComponent = (comp, ctx, childFlags) => {
      if (!comp.template || seenChild.includes(comp) || seenChild.length > 8)
        return;
      seenChild.push(comp);
      const tpl = ng.parseTemplate(comp.template, comp.templateFile, {
        preserveWhitespaces: false,
        enableBlockSyntax: true,
        enableLetSyntax: true,
      });
      const where = seenChild.map((c) => c.name).join(' › ');
      const line = (span) => span.start.line + 1 + comp.offset;

      const record = (el, kind, data, c, own) =>
        actions.push({
          componente: where,
          archivo: rel(comp.templateFile),
          linea: line(el.startSourceSpan ?? el.sourceSpan),
          elemento: el.name ?? el.tagName ?? '',
          etiqueta: data.etiquetaFija ?? labelOf(el),
          tipo: kind,
          ...data,
          guardas: [...c.guards, ...own],
          estado: c.ui,
          compPath: where,
          senales: (data.senales ?? []).map((x) => `${where}|${x}`),
          despues: (data.despues ?? []).map((x) => `${where}|${x}`),
          alArrancar: (data.alArrancar ?? []).map((x) => `${where}|${x}`),
        });

      const handler = (ast, el, c, own, eventName, isChild) => {
        const http = new Map();
        const nav = new Set();
        const signals = new Set();
        const later = new Set();
        let asks = false;
        visitAst(unwrap(ast), (n) => {
          if (!(n instanceof ng.Call || n instanceof ng.SafeCall)) return;
          const chain = chainOf(n);
          if (!chain) return;
          const last = chain[chain.length - 1];
          if (chain.length === 2 && ['set', 'update'].includes(last)) {
            const arg = unwrap(n.args[0]);
            const closing =
              arg instanceof ng.LiteralPrimitive &&
              [null, false, undefined, '', 0].includes(arg.value);
            if (!closing && resolveChain(comp.node, [chain[0]]))
              signals.add(chain[0]);
            return;
          }
          const s = resolveChain(comp.node, chain);
          const d = s?.valueDeclaration;
          if (!d || !inClient(d.getSourceFile())) return;
          const body = ts.isFunctionLike(d)
            ? d.body
            : ts.isPropertyDeclaration(d) &&
                d.initializer &&
                ts.isFunctionLike(d.initializer)
              ? d.initializer.body
              : null;
          if (!body) return;
          const env = new Map();
          (ts.isFunctionLike(d) ? d : d.initializer).parameters.forEach(
            (p, i) => {
              const a = n.args[i] && unwrap(n.args[i]);
              if (
                a instanceof ng.LiteralPrimitive &&
                typeof a.value === 'string'
              )
                env.set(checker.getSymbolAtLocation(p.name), [a.value]);
            },
          );
          const e = effects(body, env, new Set([d]));
          e.http.forEach((v, k) => http.set(k, v));
          e.nav.forEach((v) => nav.add(v));
          asks ||= e.asks;
          if (chain.length === 1) {
            e.signals.forEach((v) => signals.add(v));
            e.later.forEach((v) => later.add(v));
          }
        });
        const writes = [...http.values()].filter((h) => h.verb !== 'GET');
        if (!writes.length && !nav.size && !signals.size && !later.size) return;
        if (VALUE_EVENTS.has(eventName) && !writes.length) return;
        const custom = isChild && !EVENTS.has(eventName);
        record(
          el,
          'evento',
          {
            ...(custom
              ? {
                  etiquetaFija:
                    eventName === 'save' ? 'Guardar' : `(${eventName})`,
                }
              : {}),
            evento: eventName,
            llamada: (ast.source ?? '')
              .trim()
              .replace(/\s+/g, ' ')
              .slice(0, 120),
            escrituras: writes,
            pregunta: asks,
            navegaciones: [...nav],
            senales: [...signals],
            despues: [...later],
            alArrancar: (comp.boot ??= bootSignals(comp)),
          },
          c,
          own,
        );
      };

      const guardFrom = (attrs, inputs, el, c) => {
        const own = [];
        const text = new Map(attrs.map((a) => [a.name, a.value]));
        const bound = new Map(inputs.map((i) => [i.name, i.value]));
        const literalPerms = (ast) => {
          const out = [];
          visitAst(unwrap(ast), (n) => {
            if (n instanceof ng.LiteralPrimitive && typeof n.value === 'string')
              out.push(n.value);
          });
          return out;
        };
        for (const [attribute, directive] of Object.entries(GUARD_DIRECTIVES))
          if (text.has(attribute) && !imports(comp, directive))
            unimported.set(`${rel(comp.templateFile)}|${attribute}`, {
              archivo: rel(comp.templateFile),
              linea: line(el.startSourceSpan ?? el.sourceSpan),
              atributo: attribute,
              directiva: directive,
            });
        const canOpen = imports(comp, 'CanOpenDirective');
        if (canOpen && text.get('appRequires'))
          own.push({ via: 'appRequires', perms: [text.get('appRequires')] });
        if (bound.has('appRequires'))
          own.push({
            via: 'appRequires',
            perms: literalPerms(bound.get('appRequires')),
          });
        // `appEditOnly` en un botón y `fieldset[appEditLock]` en un grupo: el permiso de edición de la pantalla.
        if (
          (text.has('appEditOnly') && imports(comp, 'EditOnlyDirective')) ||
          (text.has('appEditLock') && imports(comp, 'EditLockDirective'))
        )
          own.push({ via: 'appEditOnly', perms: [SCREEN_EDIT] });
        const link = text.has('routerLink')
          ? text.get('routerLink')
          : bound.has('routerLink')
            ? linkValue(bound.get('routerLink'))
            : bound.has('appRecordLink')
              ? linkValue(bound.get('appRecordLink'))
              : null;
        if (
          (canOpen && text.has('appCanOpen')) ||
          bound.has('appCanOpen') ||
          bound.has('appRecordLink') ||
          // La directiva pregunta por la ruta del enlace: sin ruta, no protege nada.
          (canOpen &&
            el.name === 'a' &&
            text.has('listActions') &&
            (text.has('routerLink') || bound.has('routerLink')))
        ) {
          const r = link ? matchRoute(link) : null;
          own.push({
            via: 'appCanOpen',
            perms: r && r.perm !== AUTH ? [r.perm, ...r.also] : ['*'],
          });
        }
        for (const name of ['disabled', 'hidden', 'attr.disabled'])
          if (bound.has(name)) {
            const p = exprPermissions(bound.get(name), comp, c.flags);
            // [disabled]="!puede()" protege; [disabled]="puede()" sería al revés.
            if (p.perms.length && p.inverse)
              own.push({ via: `[${name}]`, perms: p.perms });
          }
        return { own, link };
      };

      const visit = (nodes, c) => {
        for (const n of nodes) {
          if (
            n instanceof ng.TmplAstElement ||
            (ng.TmplAstComponent && n instanceof ng.TmplAstComponent)
          ) {
            const attrs = n.attributes ?? [];
            const inputs = n.inputs ?? [];
            const { own, link } = guardFrom(attrs, inputs, n, c);
            const child = bySelector.get(n.name ?? n.tagName);
            const fixed = child ? literalInputs(attrs, inputs) : null;
            const locked = [];
            if (child)
              for (const i of inputs)
                if (
                  /^(read-?only|disabled|locked|can(Edit|Save))$/i.test(i.name)
                ) {
                  const p = exprPermissions(i.value, comp, c.flags);
                  if (p.perms.length)
                    locked.push({ via: `[${i.name}]`, perms: p.perms });
                }
            // El marco de los borradores retira «Guardar» y bloquea el formulario a quien no puede cambiar
            // la pantalla (`ScreenAccess`): su propia acción nace protegida.
            const framed = (o) =>
              child?.name === 'DraftShellComponent' &&
              o.name === 'save' &&
              page.edicion
                ? [{ via: 'vx-draft-shell', perms: [SCREEN_EDIT] }]
                : [];
            for (const o of n.outputs ?? [])
              if (EVENTS.has(o.name) || VALUE_EVENTS.has(o.name) || child)
                handler(
                  o.handler,
                  n,
                  c,
                  [...own, ...locked, ...framed(o)],
                  o.name,
                  Boolean(child),
                );
            if (link && link.startsWith('/')) {
              const r = matchRoute(link);
              if (r)
                record(
                  n,
                  'enlace',
                  {
                    llamada: link.replaceAll(PLACE, ':x'),
                    escrituras: [],
                    navegaciones: [link],
                    senales: [],
                  },
                  c,
                  own,
                );
            }
            const outside = applicationOf(inputs, comp);
            if (outside)
              record(
                n,
                'enlace',
                {
                  llamada: outside,
                  escrituras: [],
                  navegaciones: [outside],
                  senales: [],
                },
                c,
                own,
              );
            // Un `fieldset` desactivado lo está con todo lo suyo, y lo que se oculta se oculta entero.
            const reach =
              n.name === 'fieldset' ? own : own.filter((g) => HIDES.has(g.via));
            const inner = reach.length
              ? { ...c, guards: [...c.guards, ...reach] }
              : c;
            if (child) {
              const flags = new Map();
              for (const i of inputs) {
                const p = exprPermissions(i.value, comp, c.flags);
                if (p.perms.length) flags.set(i.name, p.perms);
              }
              visitComponent(
                child,
                { ...inner, guards: [...inner.guards, ...own], flags, fixed },
                flags,
              );
            }
            visit(n.children ?? [], inner);
          } else if (n instanceof ng.TmplAstTemplate) {
            let next = c;
            for (const a of [
              ...(n.templateAttrs ?? []),
              ...(n.inputs ?? []),
              ...(n.attributes ?? []),
            ]) {
              if (a.name === 'appHasPermission') {
                const out = [];
                if (typeof a.value === 'string') out.push(a.value);
                else
                  visitAst(unwrap(a.value), (x) => {
                    if (
                      x instanceof ng.LiteralPrimitive &&
                      typeof x.value === 'string'
                    )
                      out.push(x.value);
                  });
                next = {
                  ...next,
                  guards: [
                    ...next.guards,
                    {
                      via: '*appHasPermission',
                      perms: out.length ? out : ['*'],
                    },
                  ],
                };
              } else if (a.name === 'ngIf' && typeof a.value !== 'string') {
                const p = exprPermissions(a.value, comp, c.flags);
                if (p.lets)
                  next = {
                    ...next,
                    guards: [...next.guards, { via: '*ngIf', perms: p.perms }],
                  };
                next = {
                  ...next,
                  ui: [
                    ...next.ui,
                    ...memberNames(a.value, comp).map((x) => `${where}|${x}`),
                  ],
                };
              }
            }
            visit(n.children ?? [], next);
          } else if (n instanceof ng.TmplAstIfBlock) {
            let inverseBefore = [];
            for (const b of n.branches) {
              const known = b.expression
                ? decided(b.expression, c.fixed)
                : null;
              if (known === false) continue;
              let next = c;
              if (b.expression) {
                const p = exprPermissions(b.expression, comp, c.flags);
                if (p.lets)
                  next = {
                    ...next,
                    guards: [...next.guards, { via: '@if', perms: p.perms }],
                  };
                else if (inverseBefore.length)
                  next = {
                    ...next,
                    guards: [
                      ...next.guards,
                      { via: '@else', perms: inverseBefore },
                    ],
                  };
                if (p.inverse) inverseBefore = p.perms;
                next = {
                  ...next,
                  ui: [
                    ...next.ui,
                    ...memberNames(b.expression, comp).map(
                      (x) => `${where}|${x}`,
                    ),
                  ],
                };
              } else if (inverseBefore.length)
                next = {
                  ...next,
                  guards: [
                    ...next.guards,
                    { via: '@else', perms: inverseBefore },
                  ],
                };
              visit(b.children, next);
              if (known === true) break;
            }
          } else if (n instanceof ng.TmplAstForLoopBlock) {
            visit(n.children, c);
            if (n.empty) visit(n.empty.children, c);
          } else if (n instanceof ng.TmplAstSwitchBlock) {
            const ui = [
              ...c.ui,
              ...memberNames(n.expression, comp).map((x) => `${where}|${x}`),
            ];
            (n.cases ?? []).forEach((k) => visit(k.children, { ...c, ui }));
            (n.groups ?? []).forEach((g) => visit(g.children, { ...c, ui }));
          } else if (n instanceof ng.TmplAstDeferredBlock) {
            visit(n.children, c);
            [n.placeholder, n.loading, n.error].forEach(
              (x) => x && visit(x.children, c),
            );
          } else if (n.children) visit(n.children, c);
        }
      };
      visit(tpl.nodes, { ...ctx, flags: childFlags });
      seenChild.pop();
    };

    visitComponent(
      page.comp,
      { guards: [], ui: [], flags: new Map(), fixed: page.entradas },
      new Map(),
    );
    return actions;
  }

  // ---------------------------------------------------------------- 4. Evaluación

  function allowed(perms, held) {
    return perms.every((p) => p === AUTH || held.has(p));
  }

  const pages = [];
  const compByFile = new Map(
    [...components.entries()].map(([k, v]) => [
      k.split('#')[0] + '#' + v.name,
      v,
    ]),
  );
  for (const m of inventory.modulos)
    for (const r of m.rutas) {
      const comp = compByFile.get(`${r.archivoComponente}#${r.componente}`);
      if (comp)
        pages.push({
          comp,
          ruta: r.path,
          edicion: r.editPermission ?? undefined,
          modulo: m.id ?? m.modulo ?? m.titulo ?? '',
          permiso:
            !r.permission || r.permission === 'AUTHENTICATED_ONLY'
              ? AUTH
              : r.permission,
          ademas: r.alsoNeeds ?? [],
          clase: 'pantalla',
          menu: r.menuLabel ?? r.titulo ?? '',
        });
    }
  for (const s of inventory.ajustes) {
    const comp = compByFile.get(`${s.archivoComponente}#${s.componente}`);
    if (comp)
      pages.push({
        comp,
        paises: s.countries ?? undefined,
        exceptoPaises: s.exceptCountries ?? undefined,
        ruta: `#settings/${s.id}`,
        modulo: 'ajustes',
        permiso: s.viewPermission ?? AUTH,
        edicion: s.editPermission,
        personal: s.scope === 'personal',
        entradas: new Map(
          [...(s.inputs ?? '').matchAll(/(\w+):\s*'([^']*)'/g)].map((m) => [
            m[1],
            m[2],
          ]),
        ),
        clase: 'ajustes',
        menu: s.titulo,
      });
  }

  // Una pantalla «nuevo» que comparte componente con la de un documento existente se mide en esta última:
  // los botones de un documento guardado no aparecen al crearlo. Y primero las que solo piden ver.
  const withId = new Set(
    pages.filter((p) => /\/:\w+/.test(p.ruta)).map((p) => p.comp),
  );
  const measured = pages
    .filter((p) => !(p.ruta.endsWith('/new') && withId.has(p.comp)))
    .sort(
      (a, b) =>
        Number(b.permiso.endsWith(':view')) -
        Number(a.permiso.endsWith(':view')),
    );

  // ---------------------------------------------------------------- 4 bis. Acciones declaradas como datos (menús contextuales y barras de documento)

  const dataActions = [];

  /** Una acción declarada como datos, con lo que ejecuta y el permiso que dice pedir. */
  function recordData(literal, prop, done, page, sf) {
    const ops = [];
    for (const w of [...done.http.values()].filter((h) => h.verb !== 'GET'))
      for (const h of matchEndpoint(w.verb, w.url))
        ops.push({ op: `${w.verb} ${h.path}`, perms: h.perms });
    for (const u of done.nav) {
      const r = matchRoute(u);
      if (r) ops.push(needOf(u, r));
    }
    const label = prop('label');
    const key =
      label?.initializer && ts.isStringLiteralLike(label.initializer)
        ? label.initializer.text
        : '';
    const permission = prop('permission')?.initializer;
    const declared = !permission
      ? []
      : (ts.isArrayLiteralExpression(permission)
          ? [...permission.elements]
          : [permission]
        ).flatMap((x) =>
          evalStr(x, new Map()).filter((v) => v && !v.includes(PLACE)),
        );
    const id = prop('id')?.initializer;
    dataActions.push({
      archivo: rel(sf.fileName),
      linea: lineOf(sf, literal),
      ruta: page.ruta,
      permiso_pantalla: page.permiso,
      id: id && ts.isStringLiteralLike(id) ? id.text : '',
      clave: key,
      etiqueta: tr(key) ?? key,
      permiso: declared.length ? declared.join(' + ') : null,
      permisos: declared,
      componente: page.dibuja,
      senales: [...done.signals, ...done.later],
      ops,
    });
  }

  /** `orderActions(order, (action) => this.run(action))` → cada acción con lo que hace `steps[action]`. */
  function declaredActions(call, page) {
    const decl = checker.getResolvedSignature(call)?.declaration;
    const sf = decl?.getSourceFile();
    if (!sf?.fileName.endsWith('.actions.ts') || !decl.body) return;
    const callback = call.arguments.find((a) => ts.isArrowFunction(a));
    if (!callback) return;
    // El método de la página al que se delega y, en él, el objeto con un paso por acción.
    let steps = null;
    const seen = new Set();
    const find = (n) => {
      if (steps) return;
      // `steps[action]`: el objeto se declara junto a la llamada o en el método al que se delega.
      if (ts.isElementAccessExpression(n) && ts.isIdentifier(n.expression)) {
        const init = symbolOf(n.expression)?.valueDeclaration?.initializer;
        if (init && ts.isObjectLiteralExpression(init)) {
          steps = init;
          return;
        }
      }
      if (ts.isCallExpression(n)) {
        const target = checker.getResolvedSignature(n)?.declaration;
        if (
          target?.body &&
          !seen.has(target) &&
          target.getSourceFile() === call.getSourceFile()
        ) {
          seen.add(target);
          find(target.body);
        }
      }
      ts.forEachChild(n, find);
    };
    find(callback.body);
    // Una lista solo pide la acción al documento (`DocumentIntentService`): allí se mide.
    if (!steps) return;
    const visit = (n) => {
      if (ts.isObjectLiteralExpression(n)) {
        const prop = (k) =>
          n.properties.find(
            (x) => ts.isPropertyAssignment(x) && x.name.getText() === k,
          );
        const id = prop('id')?.initializer;
        if (id && ts.isStringLiteralLike(id) && prop('label') && prop('run')) {
          const step = steps.properties.find(
            (x) => ts.isPropertyAssignment(x) && x.name.text === id.text,
          )?.initializer;
          const body =
            step && ts.isArrowFunction(step) ? step.body : (step ?? null);
          if (body) recordData(n, prop, effects(body), page, sf);
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(decl.body);
  }

  const drawn = new Map();
  for (const page of pages)
    for (const comp of allChildren(page.comp))
      if (!drawn.has(comp)) drawn.set(comp, page);
  for (const [comp, page] of drawn) {
    const sf = comp.node.getSourceFile();
    const visit = (n) => {
      if (ts.isObjectLiteralExpression(n)) {
        const prop = (k) =>
          n.properties.find(
            (x) =>
              (ts.isPropertyAssignment(x) || ts.isMethodDeclaration(x)) &&
              x.name.getText() === k,
          );
        const run = prop('run');
        const label = prop('label');
        if (run && ((label && prop('id')) || prop('permission'))) {
          const body = ts.isMethodDeclaration(run) ? run.body : run.initializer;
          const fn =
            body && (ts.isArrowFunction(body) || ts.isFunctionExpression(body))
              ? body.body
              : body;
          recordData(n, prop, effects(fn), { ...page, dibuja: comp.name }, sf);
        }
      }
      // Las acciones de un documento, declaradas una vez en su `*.actions.ts`: se leen allí y se siguen
      // hasta el método de esta página que ejecuta cada una.
      if (ts.isCallExpression(n))
        declaredActions(n, { ...page, dibuja: comp.name });
      ts.forEachChild(n, visit);
    };
    visit(comp.node);
  }

  /** Revisados a mano, uno por uno: el código los protege de una forma que este recorrido no ve. */
  const DISCARDED = [
    {
      archivo: 'workflow-designer.page.html',
      llamada: 'reload()',
      motivo:
        'el diseñador entra en solo lectura (readOnly) y no valida ni guarda',
    },
    {
      archivo: 'workflow-designer.page.html',
      llamada: 'openVersions()',
      motivo: 'solo abre el historial; el diseñador está en solo lectura',
    },
    {
      archivo: 'workflow-designer.page.html',
      llamada: 'openVersion(version.id)',
      motivo: 'solo abre una versión; el diseñador está en solo lectura',
    },
    {
      archivo: 'pinned-charts.component.ts',
      llamada: 'unpin($event)',
      motivo:
        'solo existe para quien ya fijó gráficos, y para fijarlos hizo falta el mismo permiso',
    },
  ];
  const discardedSeen = [];

  /** «Componente|señal» → las acciones declaradas como datos que la encienden (abren un panel). */
  const dataSetters = new Map();
  for (const action of dataActions)
    for (const signal of action.senales) {
      const key = `${action.componente}|${signal}`;
      if (!dataSetters.has(key)) dataSetters.set(key, []);
      dataSetters.get(key).push({
        guardas: action.permisos.length
          ? [{ via: 'permission', perms: action.permisos }]
          : [],
        ops: action.ops,
      });
    }

  /** Lo que tiene quien abre la pantalla: su permiso, el de ver del mismo dominio y lo demás que pide. */
  const heldBy = (page) =>
    new Set([
      page.permiso,
      `${page.permiso.split(':')[0]}:view`,
      ...(page.ademas ?? []),
    ]);
  /** Una página que cambia con sus entradas (`view`) se recorre una vez por cada forma. */
  const cacheKey = (page) =>
    `${page.comp.file ?? page.comp.templateFile}#${page.comp.name}#${[...(page.entradas ?? [])].join('&')}`;

  const cache = new Map();
  const findings = [];
  const mismatches = [];
  const unresolved = new Map();
  let withNeed = 0;
  let guardedCount = 0;
  const seenAction = new Map();
  const everyAction = [];

  for (const page of measured) {
    if (!cache.has(cacheKey(page)))
      cache.set(cacheKey(page), analysePage(page));
    const actions = cache.get(cacheKey(page));
    // Quien tiene `x:create` tiene `x:view`: no se cuenta como fallo volver a la lista del mismo dominio.
    const held = heldBy(page);

    const resolved = actions.map((a) => {
      const api = [];
      for (const w of a.escrituras) {
        const hits = matchEndpoint(w.verb, w.url);
        if (!hits.length)
          unresolved.set(
            `${w.verb} ${w.url.replaceAll(PLACE, ':x')}`,
            `${w.file}:${w.line}`,
          );
        for (const h of hits)
          api.push({
            op: `${w.verb} ${h.path}`,
            perms: h.perms,
            api: `${h.file}:${h.line}`,
          });
      }
      for (const u of a.navegaciones) {
        for (const o of APPLICATIONS.get(u) ?? [])
          api.push({ ...o, api: null });
        const r = matchRoute(u);
        if (r) api.push({ ...needOf(u, r), api: null });
      }
      const seen = new Set();
      return {
        ...a,
        ops: api.filter((x) => {
          const k = x.op + x.perms;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        }),
      };
    });
    // Un botón que solo abre un editor en línea necesita lo que necesite ese editor.
    const openers = new Set();
    for (const a of resolved) {
      if (a.ops.some((o) => !o.perms.includes(AUTH)) || !a.senales.length)
        continue;
      const inner = resolved.filter(
        (b) =>
          b !== a &&
          b.estado.some((e) => a.senales.includes(e)) &&
          !b.guardas.length &&
          b.ops.some(
            (o) =>
              o.op.match(/^(POST|PUT|PATCH|DELETE)/) && !o.perms.includes(AUTH),
          ),
      );
      if (!inner.length || a.estado.some((e) => a.senales.includes(e)))
        continue;
      a.abre = uniq(inner.map((b) => b.etiqueta).filter(Boolean)).slice(0, 4);
      a.ops = inner.flatMap((b) => b.ops);
      a.senales.forEach((s) => openers.add(s));
    }
    // Y lo que solo aparece después de un clic protegido (un diálogo) está protegido por quien lo abre.
    const boot = new Set(resolved.flatMap((a) => a.alArrancar));
    const setters = (a, signal) => [
      ...resolved.filter(
        (b) =>
          b !== a &&
          !b.estado.includes(signal) &&
          (b.senales.includes(signal) || b.despues.includes(signal)),
      ),
      ...(dataSetters.get(signal.split(' › ').pop()) ?? []),
    ];
    /** Los permisos de quien lo abre, o null si también se llega sin ninguno. */
    const openedWith = (a) => {
      for (const signal of a.estado) {
        if (boot.has(signal)) continue;
        const by = setters(a, signal);
        if (by.length && by.every((b) => b.guardas.length))
          return by.map((b) => concrete(b.guardas));
      }
      return null;
    };
    /** Los permisos que piden unas guardas, con el de edición de la pantalla ya traducido. */
    const concrete = (guards) =>
      guards.flatMap((g) =>
        g.perms.map((p) =>
          // Sin permiso de edición propio, quien abre la pantalla puede cambiarla: no protege nada más.
          p === SETTINGS_EDIT
            ? (page.edicion ?? '*')
            : p === SCREEN_EDIT
              ? (page.edicion ?? page.permiso)
              : p,
        ),
      );
    // Lo que aparece tras otra acción ya contada (el diálogo de «Emitir») no se cuenta como una acción más.
    const afterOffered = (a) =>
      a.estado.some(
        (signal) =>
          !boot.has(signal) &&
          setters(a, signal).some(
            (b) =>
              !b.guardas.length && b.ops.some((o) => !o.perms.includes(AUTH)),
          ),
      );
    for (const a of resolved) {
      const needs = a.ops.filter((o) => !o.perms.includes(AUTH));
      everyAction.push({
        ruta: page.ruta,
        pantalla: page.menu,
        permiso_pantalla: page.permiso,
        etiqueta: a.etiqueta,
        elemento: a.elemento,
        tipo: a.tipo,
        llamada: a.llamada,
        donde: `${a.archivo}:${a.linea}`,
        guarda: a.guardas.flatMap((g) => g.perms),
        operaciones: uniq(a.ops.map((o) => o.op)),
        necesita: uniq(needs.map((o) => o.perms.join(' + '))),
        escribe: uniq(
          a.ops
            .filter((o) => /^(POST|PUT|PATCH|DELETE) /.test(o.op))
            .map((o) => `${o.op} ← ${o.perms.join(' + ')}`),
        ),
      });
      if (!needs.length) continue;
      withNeed++;
      const openedBy = a.guardas.length ? null : openedWith(a);
      if (
        openedBy?.every(
          (perms) =>
            perms.includes('*') ||
            needs.some((o) => allowed(o.perms, new Set([...held, ...perms]))),
        )
      ) {
        guardedCount++;
        continue;
      }
      const nested = a.estado.some((e) => openers.has(e)) || afterOffered(a);
      const gperms = concrete(a.guardas);
      const base = {
        modulo: page.modulo,
        pantalla: page.menu,
        ruta: page.ruta,
        clase: page.clase,
        permiso_pantalla: page.permiso,
        permiso_edicion: page.edicion ?? undefined,
        paises: page.paises,
        excepto_paises: page.exceptoPaises,
        archivo: a.archivo,
        linea: a.linea,
        componente: a.componente,
        elemento: a.elemento,
        etiqueta: a.etiqueta,
        llamada: a.llamada,
        tipo: a.tipo,
        abre: a.abre,
        necesita: uniq(needs.map((o) => o.perms.join(' + '))),
        operaciones: uniq(needs.map((o) => o.op)).slice(0, 6),
        api: uniq(needs.map((o) => o.api).filter(Boolean)).slice(0, 4),
        secundaria: nested,
      };
      if (a.guardas.length) {
        guardedCount++;
        const extended = new Set([...held, ...gperms]);
        if (
          !gperms.includes('*') &&
          !needs.some((o) => allowed(o.perms, extended))
        )
          mismatches.push({ ...base, guarda: gperms });
        continue;
      }
      // Una política («solo el propietario») no se puede evaluar aquí: decide el permiso con nombre que la
      // acompaña y, si la ruta no tiene ninguno, la acción no se cuenta.
      // Si la acción escribe, decide la escritura: abrir una lista después de guardar es su consecuencia.
      const writes = needs.filter((o) =>
        /^(POST|PUT|PATCH|DELETE) /.test(o.op),
      );
      const evaluable = (writes.length ? writes : needs)
        .map((o) =>
          o.perms.filter((p) => !p.startsWith('policy:') && !p.startsWith('?')),
        )
        .filter((list) => list.length);
      if (!evaluable.length || evaluable.some((list) => allowed(list, held)))
        continue;
      const discarded = DISCARDED.find(
        (d) => a.archivo.endsWith(d.archivo) && a.llamada === d.llamada,
      );
      if (discarded) {
        discardedSeen.push({ ruta: page.ruta, ...discarded });
        continue;
      }
      if (page.personal) continue;
      const key = `${a.archivo}:${a.linea}:${a.llamada}`;
      if (seenAction.has(key)) {
        seenAction.get(key).tambien_en.push(page.ruta);
        continue;
      }
      const f = {
        ...base,
        necesita: uniq(evaluable.map((list) => list.join(' + '))),
        tambien_en: [],
      };
      seenAction.set(key, f);
      findings.push(f);
    }
  }

  /** Las que piden otro permiso que el de la API, o ninguno cuando la API sí pide uno. */
  const wrongData = dataActions
    .map((action) => {
      const writes = action.ops.filter((o) => !o.op.startsWith('abrir '));
      const needs = uniq(
        (writes.length ? writes : action.ops).flatMap((o) => o.perms),
      ).filter(
        (p) => p !== AUTH && !p.startsWith('policy:') && !p.startsWith('?'),
      );
      const held = new Set([
        action.permiso_pantalla,
        `${action.permiso_pantalla.split(':')[0]}:view`,
        ...action.permisos,
      ]);
      const missing = needs.filter((p) => !held.has(p));
      // Un permiso de más esconde la acción a quien la API sí se la permite.
      // Abrir el documento para que haga algo (`DocumentIntentService`) sí puede pedir más: el de ese algo.
      const extra =
        needs.length && writes.length
          ? action.permisos.filter((p) => !needs.includes(p))
          : [];
      return { ...action, necesita: needs, falta: missing, sobra: extra };
    })
    .filter((action) => action.falta.length || action.sobra.length);

  // ---------------------------------------------------------------- 6. Los roles que el producto trae de fábrica

  const roleHolds = (perms, need) =>
    need === AUTH ||
    perms.some((p) =>
      need.startsWith('platform:')
        ? p === need
        : p === '*' ||
          p === need ||
          (p.endsWith(':*') && need.startsWith(p.slice(0, -1))),
    );
  const roles = [];
  {
    const file = path.join(API, 'config/roles.config.ts');
    const sf = ts.createSourceFile(
      file,
      fs.readFileSync(file, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    );
    const visit = (n) => {
      if (ts.isObjectLiteralExpression(n)) {
        const prop = (k) =>
          n.properties.find(
            (x) => ts.isPropertyAssignment(x) && x.name.getText() === k,
          )?.initializer;
        const list = prop('permissions');
        if (prop('name') && list && ts.isArrayLiteralExpression(list)) {
          roles.push({
            rol: prop('name').getText().split('.').pop(),
            permisos: list.elements.map((e) =>
              ts.isStringLiteralLike(e)
                ? e.text
                : (permissionValues.get(e.name?.text) ?? e.getText()),
            ),
          });
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  // La política («solo el propietario») depende de la persona, no del rol: aquí decide el permiso con nombre.
  const canDo = (perms, need) =>
    need
      .split(' + ')
      .filter((x) => !x.startsWith('policy:'))
      .every((x) => !x.startsWith('?') && roleHolds(perms, x));
  const byRole = roles.map(({ rol, permisos }) => {
    const opened = pages.filter((p) => roleHolds(permisos, p.permiso));
    const hits = findings.filter(
      (f) =>
        [f.ruta, ...f.tambien_en].some((r) =>
          opened.some((p) => p.ruta === r),
        ) && !f.necesita.some((n) => canDo(permisos, n)),
    );
    const menu = inventory.modulos
      .map((m) => ({
        modulo: m.id ?? m.titulo,
        entradas: m.rutas.filter(
          (r) =>
            r.menuLabel &&
            roleHolds(
              permisos,
              !r.permission || r.permission === 'AUTHENTICATED_ONLY'
                ? AUTH
                : r.permission,
            ) &&
            (r.alsoNeeds ?? []).every((p) => roleHolds(permisos, p)) &&
            (!r.anyOf?.length || r.anyOf.some((p) => roleHolds(permisos, p))),
        ).length,
      }))
      .filter((m) => m.entradas);
    return {
      rol,
      permisos,
      pantallas_que_abre: opened.length,
      entradas_de_menu: menu,
      acciones_rechazadas: hits
        .filter((h) => !h.secundaria)
        .map((h) => ({
          ruta: [h.ruta, ...h.tambien_en].find((r) =>
            opened.some((p) => p.ruta === r),
          ),
          etiqueta: h.etiqueta,
          llamada: h.llamada,
          necesita: h.necesita,
          donde: `${h.archivo}:${h.linea}`,
        })),
    };
  });

  // ---------------------------------------------------------------- 7. Llamadas del cliente a rutas que la API no tiene

  const calls = { total: 0, sin_ruta: [] };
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
        )
      ) {
        const decl = checker.getResolvedSignature(n)?.declaration;
        if (isHttpClient(decl)) {
          const verb = n.expression.name.text.toUpperCase();
          const urls = evalStr(n.arguments[0], new Map()).filter(
            (u) =>
              segments(u).some((x) => x !== PLACE) &&
              !/^https?:|^\/?assets|\.json$/.test(u),
          );
          if (urls.length) {
            calls.total++;
            if (!urls.some((u) => matchEndpoint(verb, u).length)) {
              let method = n.parent;
              while (
                method &&
                !ts.isMethodDeclaration(method) &&
                !ts.isPropertyDeclaration(method)
              )
                method = method.parent;
              calls.sin_ruta.push({
                llamada: `${verb} ${urls.map((u) => u.replaceAll(PLACE, ':x')).join(' | ')}`,
                metodo: method?.name?.getText() ?? '',
                donde: `${rel(sf.fileName)}:${lineOf(sf, n)}`,
              });
            }
          }
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }

  // ---------------------------------------------------------------- 8. Pantallas que para leer necesitan el permiso de otro módulo

  /** Lo que un componente pide al abrirse: constructor, ngOnInit, efectos y campos que se cargan solos. */
  function bootReads(comp) {
    if (comp.reads) return comp.reads;
    const reads = new Map();
    for (const m of comp.node.members) {
      let body = null;
      if (ts.isConstructorDeclaration(m)) body = m.body;
      else if (
        ts.isMethodDeclaration(m) &&
        /^ng(OnInit|AfterViewInit|OnChanges)$/.test(m.name.getText())
      )
        body = m.body;
      else if (
        ts.isPropertyDeclaration(m) &&
        m.initializer &&
        !ts.isArrowFunction(m.initializer) &&
        !ts.isFunctionExpression(m.initializer) &&
        !/^(computed|inject|signal|input|output|viewChild|contentChild)\b/.test(
          m.initializer.getText(),
        )
      )
        body = m.initializer;
      if (!body) continue;
      effects(body).http.forEach((h, k) => {
        if (h.verb === 'GET') reads.set(k, h);
      });
    }
    return (comp.reads = [...reads.values()]);
  }
  function childrenOf(comp) {
    if (comp.children) return comp.children;
    const found = new Set();
    const walk = (nodes, guarded) =>
      (nodes ?? []).forEach((n) => {
        if (!n || typeof n !== 'object') return;
        const child = bySelector.get(n.name ?? n.tagName);
        // Lo que está detrás de una condición puede no aparecer: solo cuenta lo que se pinta siempre.
        if (child && !guarded && child !== comp) found.add(child);
        if (n instanceof ng.TmplAstIfBlock)
          n.branches.forEach((b) => walk(b.children, true));
        else if (n instanceof ng.TmplAstSwitchBlock)
          (n.groups ?? n.cases ?? []).forEach((g) => walk(g.children, true));
        else if (
          n instanceof ng.TmplAstDeferredBlock ||
          n instanceof ng.TmplAstTemplate
        )
          walk(n.children, true);
        else walk(n.children, guarded);
      });
    if (comp.template)
      walk(
        ng.parseTemplate(comp.template, comp.templateFile, {
          enableBlockSyntax: true,
          enableLetSyntax: true,
        }).nodes,
        false,
      );
    return (comp.children = [...found]);
  }
  const crossReads = [];
  for (const page of measured) {
    if (page.permiso === AUTH) continue;
    const held = heldBy(page);
    const all = [page.comp, ...childrenOf(page.comp)].flatMap(bootReads);
    const seen = new Set();
    for (const r of all) {
      const hits = matchEndpoint('GET', r.url);
      if (!hits.length || hits.some((h) => allowed(h.perms, held))) continue;
      const need = hits[0].perms.join(' + ');
      const key = `${hits[0].path}|${need}`;
      if (seen.has(key)) continue;
      seen.add(key);
      crossReads.push({
        modulo: page.modulo,
        pantalla: page.menu,
        ruta: page.ruta,
        permiso_pantalla: page.permiso,
        pide: `GET ${hits[0].path}`,
        necesita: need,
        desde: `${r.file}:${r.line}`,
        api: `${hits[0].file}:${hits[0].line}`,
      });
    }
  }

  for (const r of byRole) {
    const opened = new Set(
      pages.filter((p) => roleHolds(r.permisos, p.permiso)).map((p) => p.ruta),
    );
    const denied = new Map();
    for (const c of crossReads)
      if (opened.has(c.ruta) && !canDo(r.permisos, c.necesita)) {
        if (!denied.has(c.ruta))
          denied.set(c.ruta, {
            ruta: c.ruta,
            pantalla: c.pantalla,
            en_el_menu: inventory.modulos.some((m) =>
              m.rutas.some((x) => x.path === c.ruta && x.menuLabel),
            ),
            pide: [],
          });
        denied.get(c.ruta).pide.push(`${c.pide} → ${c.necesita}`);
      }
    r.lecturas_rechazadas = [...denied.values()];
  }

  // ---------------------------------------------------------------- 9. Grafo de navegación y API sin pantalla

  /** Rutas del cliente que nombra una clase, aunque sea como dato (`commands: [...]`, `link: '/…'`). */
  function namedRoutes(comp) {
    if (comp.named) return comp.named;
    const out = new Map();
    const add = (url, node) => {
      if (!url.startsWith('/')) return;
      const r = matchRoute(url.split('?')[0]);
      if (r && r.path !== '/')
        out.set(
          r.path,
          `${rel(node.getSourceFile().fileName)}:${lineOf(node.getSourceFile(), node)}`,
        );
    };
    const visit = (n) => {
      if (
        ts.isArrayLiteralExpression(n) &&
        n.elements.length &&
        !n.elements.some(
          (e) => ts.isObjectLiteralExpression(e) || ts.isSpreadElement(e),
        )
      ) {
        const first = evalStr(n.elements[0], new Map());
        if (first.some((u) => u.startsWith('/'))) {
          navArray(n, new Map()).forEach((u) => add(u.replace(/\/+/g, '/'), n));
          return;
        }
      }
      if (
        (ts.isStringLiteralLike(n) && n.text.startsWith('/')) ||
        (ts.isTemplateExpression(n) && n.head.text.startsWith('/'))
      ) {
        evalStr(n, new Map()).forEach((u) => add(u, n));
        return;
      }
      ts.forEachChild(n, visit);
    };
    comp.node.members.forEach(visit);
    return (comp.named = out);
  }
  /** Componentes hijos, también los que solo aparecen tras una condición. */
  function allChildren(comp, seen = new Set()) {
    if (seen.has(comp) || !comp.template) return seen;
    seen.add(comp);
    const walk = (nodes) =>
      (nodes ?? []).forEach((n) => {
        if (!n || typeof n !== 'object') return;
        const child = bySelector.get(n.name ?? n.tagName);
        if (child) allChildren(child, seen);
        for (const group of [
          n.children,
          n.branches,
          n.cases,
          n.groups,
          n.empty && [n.empty],
          n.placeholder && [n.placeholder],
        ])
          if (Array.isArray(group)) walk(group);
      });
    walk(
      ng.parseTemplate(comp.template, comp.templateFile, {
        enableBlockSyntax: true,
        enableLetSyntax: true,
      }).nodes,
    );
    return seen;
  }
  let graph = null;
  if (options.graph) {
    const edges = new Map();
    for (const page of pages) {
      const to = edges.get(page.ruta) ?? new Map();
      for (const a of cache.get(cacheKey(page)) ?? analysePage(page))
        for (const u of a.navegaciones) {
          const r = matchRoute(u);
          if (r && r.path !== page.ruta)
            to.set(r.path, {
              etiqueta: a.etiqueta,
              donde: `${a.archivo}:${a.linea}`,
              permiso: r.perm,
            });
        }
      for (const c of allChildren(page.comp))
        namedRoutes(c).forEach((where, r) => {
          if (r !== page.ruta && !to.has(r))
            to.set(r, {
              etiqueta: '',
              donde: where,
              permiso: clientRoutes.find((x) => x.path === r)?.perm,
            });
        });
      edges.set(page.ruta, to);
    }
    const inMenu = new Set(
      inventory.modulos.flatMap((m) =>
        m.rutas.filter((r) => r.menuLabel).map((r) => r.path),
      ),
    );
    const incoming = new Map();
    edges.forEach((to, from) =>
      to.forEach((v, k) => incoming.set(k, [...(incoming.get(k) ?? []), from])),
    );
    // Quién nombra una ruta fuera de las pantallas (marco, buscador, avisos).
    const elsewhere = new Map();
    for (const sf of program.getSourceFiles()) {
      if (
        !inClient(sf) ||
        !sf.fileName.startsWith(CLIENT) ||
        /\.spec\.ts$|\/manifests\/|app\.routes/.test(sf.fileName)
      )
        continue;
      const visit = (n) => {
        if (
          (ts.isStringLiteralLike(n) || ts.isTemplateExpression(n)) &&
          n.getText().slice(1).startsWith('/')
        )
          evalStr(n, new Map()).forEach((u) => {
            const r = u.startsWith('/') && matchRoute(u.split('?')[0]);
            if (r)
              elsewhere.set(
                r.path,
                uniq([...(elsewhere.get(r.path) ?? []), rel(sf.fileName)]),
              );
          });
        ts.forEachChild(n, visit);
      };
      visit(sf);
    }
    const used = new Set();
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
          ['get', 'post', 'put', 'patch', 'delete', 'request'].includes(
            n.expression.name.text,
          )
        ) {
          const decl = checker.getResolvedSignature(n)?.declaration;
          if (isHttpClient(decl)) {
            const verb = n.expression.name.text.toUpperCase();
            evalStr(n.arguments[0], new Map()).forEach((u) =>
              matchEndpoint(verb, u).forEach((h) =>
                used.add(`${h.verb ?? verb} ${h.path}`),
              ),
            );
          }
        }
        ts.forEachChild(n, visit);
      };
      visit(sf);
    }
    const byController = new Map();
    for (const e of endpoints) {
      const o = byController.get(e.file) ?? {
        archivo: e.file,
        rutas: 0,
        usadas: 0,
        sin_uso: [],
      };
      o.rutas++;
      if (used.has(`${e.verb} ${e.path}`)) o.usadas++;
      else
        o.sin_uso.push({
          ruta: `${e.verb} ${e.path}`,
          permiso: e.perms.join(' + '),
        });
      byController.set(e.file, o);
    }
    // Lo que solo existe en el menú del clic derecho: su operación no la ofrece ningún botón ni enlace visible.
    const visibleOps = new Map();
    for (const page of pages)
      for (const a of cache.get(cacheKey(page)) ?? [])
        for (const w of a.escrituras)
          for (const h of matchEndpoint(w.verb, w.url)) {
            const k = `${w.verb} ${h.path}`;
            visibleOps.set(k, uniq([...(visibleOps.get(k) ?? []), page.ruta]));
          }
    const rightClickOnly = dataActions
      .filter(
        (d) =>
          d.ops.some((o) => !o.op.startsWith('abrir ')) &&
          d.ops
            .filter((o) => !o.op.startsWith('abrir '))
            .every((o) => !visibleOps.has(o.op)),
      )
      .map((d) => ({
        etiqueta: d.etiqueta,
        archivo: d.archivo,
        linea: d.linea,
        operacion: d.ops.find((o) => !o.op.startsWith('abrir ')).op,
        permiso: d.permiso,
      }));
    const rightClickWrites = dataActions.filter((d) =>
      d.ops.some((o) => !o.op.startsWith('abrir ')),
    );
    // Lo que borra, anula, cierra, contabiliza, paga o decide, y si la persona recibe una pregunta antes.
    const KINDS = [
      ['eliminar', /^DELETE /],
      [
        'anular',
        /\/(void|cancel|annul|reverse|dispose|retire|deactivate|archive|unlink|unreconcile|undo[\w-]*|reopen)$/,
      ],
      ['cerrar', /\/(close|lock|finalize)$/],
      [
        'contabilizar o emitir',
        /\/(post|issue|process|confirm|execute|run|apply[\w-]*)$/,
      ],
      ['pagar', /\/(pay|mark-paid|payments?|collect)$/],
      ['enviar', /\/(send|submit|resend|transmit)$/],
      ['decidir', /\/(approve|reject|accept|decline)$/],
    ];
    const consequential = [];
    const seenOp = new Set();
    for (const page of measured) {
      const actions = cache.get(cacheKey(page)) ?? [];
      const setBy = (signal) =>
        actions.some(
          (b) =>
            !b.estado.includes(signal) &&
            (b.senales.includes(signal) || b.despues.includes(signal)),
        );
      const boot = new Set(actions.flatMap((a) => a.alArrancar ?? []));
      for (const a of actions)
        for (const w of a.escrituras)
          for (const h of matchEndpoint(w.verb, w.url)) {
            const op = `${w.verb} ${h.path}`;
            const kind = KINDS.find(([, re]) => re.test(op))?.[0];
            const key = `${a.archivo}:${a.linea}:${op}`;
            if (!kind || seenOp.has(key)) continue;
            seenOp.add(key);
            consequential.push({
              tipo: kind,
              operacion: op,
              etiqueta: a.etiqueta,
              llamada: a.llamada,
              ruta: page.ruta,
              pantalla: page.menu,
              donde: `${a.archivo}:${a.linea}`,
              pregunta: a.pregunta ?? false,
              segundo_paso: a.estado.some((e) => !boot.has(e) && setBy(e)),
            });
          }
    }
    const screens = clientRoutes.map((r) => r.path);
    graph = {
      aristas: Object.fromEntries(
        [...edges].map(([k, v]) => [k, Object.fromEntries(v)]),
      ),
      sin_menu_ni_enlace: uniq(screens)
        .filter((r) => !inMenu.has(r) && !(incoming.get(r) ?? []).length)
        .map((r) => ({ ruta: r, nombrada_en: elsewhere.get(r) ?? [] })),
      menu_contextual_que_escribe: rightClickWrites.length,
      solo_clic_derecho: rightClickOnly,
      con_consecuencias: consequential,
      api_por_controlador: [...byController.values()].sort(
        (a, b) => b.rutas - b.usadas - (a.rutas - a.usadas),
      ),
    };
  }

  const main = findings.filter((f) => !f.secundaria);
  const writesOnly = main.filter((f) =>
    f.operaciones.some((o) => !o.startsWith('abrir ')),
  );
  const summary = {
    rutas_de_api: endpoints.length,
    pantallas_y_secciones_analizadas: pages.length,
    componentes: components.size,
    acciones_que_exigen_permiso: withNeed,
    acciones_con_guarda: guardedCount,
    acciones_ofrecidas_sin_permiso: findings.length,
    de_entrada: main.length,
    de_entrada_que_escriben: writesOnly.length,
    de_entrada_que_abren_otra_pantalla: main.length - writesOnly.length,
    dentro_de_un_editor_ya_ofrecido: findings.length - main.length,
    pantallas_afectadas: uniq(main.map((f) => f.ruta)).length,
    guardas_que_piden_otro_permiso: mismatches.length,
    escrituras_sin_emparejar_con_la_api: unresolved.size,
    acciones_de_menu_contextual: dataActions.length,
    acciones_de_menu_contextual_que_exigen_permiso: dataActions.filter((a) =>
      a.ops.some((o) => !o.perms.includes(AUTH)),
    ).length,
    de_ellas_con_permiso_declarado: dataActions.filter(
      (a) => a.permiso && a.ops.some((o) => !o.perms.includes(AUTH)),
    ).length,
    acciones_de_datos_con_otro_permiso: wrongData.length,
    atributos_de_permiso_sin_su_directiva: unimported.size,
    descartadas_tras_revisarlas_a_mano: discardedSeen.length,
    pantallas_que_leen_con_permiso_de_otro_modulo: uniq(
      crossReads.map((c) => c.ruta),
    ).length,
    llamadas_http_del_cliente_evaluadas: calls.total,
    llamadas_http_sin_ruta_en_la_api: calls.sin_ruta.length,
  };
  return {
    resumen: summary,
    hallazgos: findings,
    guardas_distintas: mismatches,
    sin_emparejar: Object.fromEntries(unresolved),
    menus_contextuales: dataActions,
    menus_con_otro_permiso: wrongData,
    atributos_sin_directiva: [...unimported.values()],
    roles_de_fabrica: byRole,
    llamadas_sin_ruta: calls.sin_ruta,
    lecturas_cruzadas: crossReads,
    descartadas: discardedSeen,
    acciones: everyAction,
    grafo: graph,
  };
}
