/**
 * Las rutas de la API, leídas de sus controladores (TypeScript AST): verbo, dirección, permisos, si vuelven
 * a pedir la contraseña y qué método las atiende. Lo comparten los controles que cruzan el cliente con el
 * servidor.
 */
import fs from 'node:fs';
import path from 'node:path';

/** Un trozo de dirección que no se conoce hasta ejecutar. */
export const PLACE = '\u0001';
/** «Basta con haber entrado»: la ruta no pide un permiso concreto. */
export const AUTH = 'authenticated';
export const uniq = (list) => [...new Set(list)];
export const segments = (p) => p.split('?')[0].split('/').filter(Boolean);

export function* walkFiles(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walkFiles(full);
    else yield full;
  }
}
export const lineOf = (sf, node) =>
  sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

/** Los decoradores de una clase o de un método, por su nombre y con sus argumentos. */
export function decoratorsOf(ts, node) {
  return (ts.getDecorators(node) ?? []).map((d) => {
    const call = ts.isCallExpression(d.expression) ? d.expression : null;
    return {
      name: (call ? call.expression : d.expression).getText(),
      args: call ? [...call.arguments] : [],
    };
  });
}

/**
 * @param {string} root raíz del repositorio
 * @param {typeof import('typescript')} ts
 */
export function readApiRoutes(root, ts) {
  const API = path.join(root, 'apps/backend/api/src/app');
  const rel = (f) => path.relative(root, f);
  const decorators = (node) => decoratorsOf(ts, node);

  const permissionValues = new Map();
  for (const file of [
    ...walkFiles(path.join(root, 'libs/shared/types/src/lib/permissions')),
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
          if (ts.isPropertyAccessExpression(a)) {
            const permission = permissionValues.get(a.name.text);
            // Sin su valor, los controles que comparan permisos dejan de ver la ruta y no lo dicen.
            if (!permission)
              throw new Error(`${a.getText()} no está en los catálogos de permisos que lee api-routes.mjs`);
            return permission;
          }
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
                      stepUp: decos.some((x) => x.name === 'RequireStepUp'),
                      handler: member.name.getText(),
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

  return { endpoints, matchEndpoint, permissionValues };
}
