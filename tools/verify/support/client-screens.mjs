/**
 * Las pantallas del cliente, leídas de donde se declaran.
 *
 * Cada pantalla del ERP se declara una sola vez: en un manifiesto de módulo
 * (`core/modules/manifests/*.manifest.ts`) o en el registro de Ajustes
 * (`features/settings/shell/settings-registry.ts`). Este lector devuelve las dos listas con lo que un
 * verificador necesita: la ruta, el permiso que la abre, el que permite cambiarla, su sitio en el menú
 * y el componente que la implementa.
 *
 * Lee el código con el compilador de TypeScript; no lo ejecuta.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

/** El permiso de lo que solo pide haber entrado (`AUTHENTICATED_ONLY` en el cliente). */
export const AUTHENTICATED = 'authenticated';

export function readClientScreens(root) {
  const ts = createRequire(path.join(root, 'package.json'))('typescript');
  const app = path.join(root, 'apps/core/client-web/src/app');
  const catalogue = JSON.parse(fs.readFileSync(path.join(root, 'apps/core/client-web/src/assets/i18n/es.json'), 'utf8'));

  const es = (key) => {
    if (!key) return null;
    if (typeof catalogue[key] === 'string') return catalogue[key];
    const value = key.split('.').reduce((node, part) => (node && typeof node === 'object' ? node[part] : undefined), catalogue);
    return typeof value === 'string' ? value : null;
  };
  const source = (file) => ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const bare = (node) => {
    while (node && (ts.isAsExpression(node) || ts.isSatisfiesExpression?.(node) || ts.isParenthesizedExpression(node))) node = node.expression;
    return node;
  };
  const property = (object, name) =>
    bare(object.properties.find((p) => ts.isPropertyAssignment(p) && (p.name.text ?? p.name.getText()) === name)?.initializer);
  /** Un texto literal, o el nombre de la constante que lo guarda. */
  const text = (object, name) => {
    const value = property(object, name);
    if (!value) return null;
    if (ts.isStringLiteralLike(value)) return value.text;
    if (ts.isIdentifier(value)) return value.text;
    if (ts.isPropertyAccessExpression(value)) return value.name.text;
    return null;
  };
  const objects = (node) => (node && ts.isArrayLiteralExpression(node) ? node.elements.map(bare).filter((e) => ts.isObjectLiteralExpression(e)) : []);
  const strings = (object, name) => (property(object, name)?.elements ?? []).filter((e) => ts.isStringLiteralLike(e)).map((e) => e.text);
  const literal = (object, name) => property(object, name)?.getText() ?? null;

  /** `() => import('…').then((m) => m.Clase)`: el archivo, la clase y la carpeta de la funcionalidad. */
  const target = (object, file) => {
    const loader = property(object, 'load');
    let module = null;
    let name = null;
    const visit = (node) => {
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) module = node.arguments[0]?.text ?? null;
      if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'm') name = node.name.text;
      ts.forEachChild(node, visit);
    };
    if (loader) visit(loader);
    if (!module) return { archivoComponente: null, componente: null, featureCarpeta: null };
    const relative = path.relative(app, path.resolve(path.dirname(file), module));
    const parts = relative.split(path.sep);
    return { archivoComponente: relative, componente: name, featureCarpeta: parts[0] === 'features' ? parts[1] : parts[0] };
  };

  const modulos = [];
  const manifests = path.join(app, 'core/modules/manifests');
  for (const name of fs.readdirSync(manifests).sort()) {
    if (!name.endsWith('.manifest.ts')) continue;
    const file = path.join(manifests, name);
    for (const statement of source(file).statements) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const declaration of statement.declarationList.declarations) {
        const manifest = bare(declaration.initializer);
        if (declaration.type?.getText() !== 'ModuleManifest' || !manifest || !ts.isObjectLiteralExpression(manifest)) continue;
        const basePath = text(manifest, 'basePath');
        modulos.push({
          const: declaration.name.getText(),
          archivo: path.relative(root, file),
          id: text(manifest, 'id'),
          titleKey: text(manifest, 'titleKey'),
          titulo: es(text(manifest, 'titleKey')),
          basePath,
          platformModule: text(manifest, 'platformModule'),
          panelOf: text(manifest, 'panelOf'),
          hidden: literal(manifest, 'hidden') === 'true',
          order: literal(manifest, 'order'),
          rutas: objects(property(manifest, 'routes')).map((route) => {
            const menu = property(route, 'menu');
            const permission = text(route, 'permission');
            return {
              path: '/' + [basePath, text(route, 'path')].filter(Boolean).join('/'),
              kind: text(route, 'kind'),
              permission: permission === 'AUTHENTICATED_ONLY' ? AUTHENTICATED : permission,
              alsoNeeds: strings(route, 'alsoNeeds'),
              anyOf: strings(route, 'anyOf'),
              editPermission: text(route, 'editPermission'),
              feature: text(route, 'feature'),
              platformModule: text(route, 'platformModule'),
              titleKey: text(route, 'titleKey'),
              titulo: es(text(route, 'titleKey')),
              menuGroup: menu ? text(menu, 'group') : null,
              menuLabelKey: menu ? text(menu, 'labelKey') : null,
              menuLabel: menu ? es(text(menu, 'labelKey')) : null,
              ...target(route, file),
              pinned: literal(route, 'pinned') === 'true',
              data: literal(route, 'data'),
            };
          }),
        });
      }
    }
  }

  const registry = path.join(app, 'features/settings/shell/settings-registry.ts');
  const declared = (name) => {
    for (const statement of source(registry).statements) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const declaration of statement.declarationList.declarations)
        if (declaration.name.getText() === name) return objects(bare(declaration.initializer));
    }
    return [];
  };
  const gruposAjustes = Object.fromEntries(declared('SETTINGS_GROUPS').map((group) => [text(group, 'id'), es(text(group, 'labelKey'))]));
  const inner = (object, name) => literal(object, name)?.replace(/^\[|\]$/g, '') ?? null;
  const ajustes = declared('SETTINGS_SECTIONS').map((section) => ({
    id: text(section, 'id'),
    grupo: text(section, 'group'),
    grupoTitulo: gruposAjustes[text(section, 'group')] ?? null,
    scope: text(section, 'scope'),
    /** Any one of them opens the section; none: whoever has a session. */
    viewPermissions: [text(section, 'viewPermission') ?? strings(section, 'viewPermission')].flat(),
    editPermission: text(section, 'editPermission'),
    feature: text(section, 'feature'),
    labelKey: text(section, 'labelKey'),
    titulo: es(text(section, 'labelKey')),
    descripcion: es(text(section, 'descriptionKey')),
    inputs: literal(section, 'inputs'),
    ...target(section, registry),
    countries: inner(section, 'countries'),
    exceptCountries: inner(section, 'exceptCountries'),
  }));

  return { modulos, ajustes, gruposAjustes };
}
