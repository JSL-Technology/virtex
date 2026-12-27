// Lo que el cliente cree que la API responde, contra lo que la API responde.
//
// El navegador y la caja declaran a mano la forma de cada respuesta y de cada cuerpo que envían. Nada
// obliga a que coincida con la del servidor. Este programa abre los dos con el compilador, une cada
// llamada HTTP con el método que la atiende y compara los dos tipos campo a campo, tal como viajan (una
// fecha viaja como texto, lo que no está definido no viaja).
//
//   node contratos.mjs [carpeta de la aplicación] [salida.json]
import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const ts = createRequire(path.join(root, 'package.json'))('typescript');
const { readApiRoutes } = await import(path.join(root, 'tools/verify/support/api-routes.mjs'));
const { openClient } = await import(path.join(root, 'tools/verify/support/client-program.mjs'));
const app = process.argv[2] ?? 'apps/core/client-web';

const { matchEndpoint } = readApiRoutes(root, ts);
// El cliente web compila sin `strict`: sin esto, ningún `null` declarado se vería.
const client = openClient(root, ts, app, { strictNullChecks: true });

const apiDir = path.join(root, 'apps/backend/api');
const parsed = ts.parseJsonConfigFileContent(ts.readConfigFile(path.join(apiDir, 'tsconfig.app.json'), ts.sys.readFile).config, ts.sys, apiDir);
const api = ts.createProgram({ rootNames: parsed.fileNames, options: { ...parsed.options, noEmit: true, skipLibCheck: true } });
const apiChecker = api.getTypeChecker();

/** El método del controlador que atiende una ruta. */
function handlerOf(endpoint) {
  const source = api.getSourceFile(path.join(root, endpoint.file));
  let found = null;
  const visit = (node) => {
    if (ts.isMethodDeclaration(node) && node.name.getText(source) === endpoint.handler) found ??= node;
    ts.forEachChild(node, visit);
  };
  if (source) visit(source);
  return found;
}

const OPAQUE = new Set(['Buffer', 'StreamableFile', 'Blob', 'ArrayBuffer', 'Observable', 'ReadableStream', 'FormData', 'File']);

/** La forma con la que un tipo viaja en JSON, a demanda y por niveles. */
function view(checker, type) {
  const parts = type.isUnion() ? type.types : [type];
  const out = { any: false, empty: false, absent: false, kinds: new Set(), values: new Set(), objects: [], arrays: [] };
  for (const part of parts) {
    const f = part.flags;
    if (f & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) out.any = true;
    else if (f & ts.TypeFlags.Null) out.empty = true;
    else if (f & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) out.absent = true;
    else if (part.isStringLiteral()) out.values.add(part.value);
    else if (f & ts.TypeFlags.StringLike) {
      if (typeof part.value === 'string') out.values.add(part.value);
      else out.kinds.add('texto');
    } else if (f & ts.TypeFlags.NumberLike) out.kinds.add('número');
    else if (f & ts.TypeFlags.BooleanLike) out.kinds.add('sí/no');
    else if (f & ts.TypeFlags.TypeParameter) out.any = true;
    else if (f & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) {
      const name = part.symbol?.name;
      if (name === 'Date') out.kinds.add('texto');
      else if (OPAQUE.has(name)) out.any = true;
      else if (checker.isArrayType(part) || checker.isTupleType(part)) out.arrays.push(checker.getTypeArguments(part)[0]);
      else if (part.getCallSignatures().length) out.absent = true;
      else {
        const json = part.getProperty('toJSON');
        if (json) out.any = true;
        else out.objects.push(part);
      }
    } else out.any = true;
  }
  return out;
}

const report = [];
const DEPTH = 5;

function fieldsOf(checker, objects, at) {
  const fields = new Map();
  for (const object of objects.filter((o) => o.symbol?.name !== 'Object'))
    for (const property of checker.getPropertiesOfType(object)) {
      const declared = property.valueDeclaration ?? property.declarations?.[0] ?? at;
      const type = checker.getTypeOfSymbolAtLocation(property, declared ?? at);
      if (type.getCallSignatures().length && !type.isUnion()) continue;
      const known = fields.get(property.name) ?? [];
      known.push({ type, optional: Boolean(property.flags & ts.SymbolFlags.Optional) });
      fields.set(property.name, known);
    }
  return fields;
}
const indexed = (checker, objects) => objects.some((o) => checker.getIndexInfosOfType(o).length > 0);

/** Compara la respuesta que declara el cliente con la que da el servidor. */
function compare(clientType, serverType, where, push, depth = 0, seen = new Set()) {
  if (!clientType || !serverType || depth > DEPTH) return;
  const c = view(client.checker, clientType);
  const s = view(apiChecker, serverType);
  if (c.any || s.any) {
    if (depth === 0) push(c.any ? 'cliente sin tipo' : 'servidor sin tipo', where, '');
    return;
  }
  if (s.empty && !c.empty && depth > 0) push('puede venir vacío', where, 'el servidor puede mandar null y el cliente no lo declara');
  const cText = c.kinds.has('texto');
  const sKinds = new Set([...s.kinds, ...(s.values.size ? ['texto'] : []), ...(s.objects.length ? ['objeto'] : []), ...(s.arrays.length ? ['lista'] : [])]);
  const cKinds = new Set([...c.kinds, ...(c.values.size ? ['texto'] : []), ...(c.objects.length ? ['objeto'] : []), ...(c.arrays.length ? ['lista'] : [])]);
  for (const kind of sKinds) if (cKinds.size && !cKinds.has(kind)) push('otro tipo', where, 'el servidor manda ' + kind + ' y el cliente espera ' + [...cKinds].join(' o '));
  if (c.values.size && !cText) {
    if (s.kinds.has('texto')) push('lista cerrada solo en el cliente', where, 'el servidor declara cualquier texto; el cliente solo ' + [...c.values].join(', '));
    const unknown = [...s.values].filter((v) => !c.values.has(v));
    if (unknown.length) push('valor desconocido', where, 'el servidor puede mandar ' + unknown.join(', ') + '; el cliente solo conoce ' + [...c.values].join(', '));
    const never = [...c.values].filter((v) => !s.values.has(v));
    if (never.length && s.values.size && !s.kinds.has('texto')) push('valor que nunca llega', where, never.join(', '));
  }
  if (c.arrays.length && s.arrays.length) compare(c.arrays[0], s.arrays[0], where + '[]', push, depth + 1, seen);
  if (c.objects.length && s.objects.length) {
    const key = c.objects.map((o) => o.id).join() + '|' + s.objects.map((o) => o.id).join();
    if (seen.has(key)) return;
    seen.add(key);
    if (indexed(client.checker, c.objects) || indexed(apiChecker, s.objects)) return;
    const mine = fieldsOf(client.checker, c.objects);
    const theirs = fieldsOf(apiChecker, s.objects);
    for (const [name, declared] of mine) {
      const actual = theirs.get(name);
      const at = where ? where + '.' + name : name;
      if (!actual) {
        push(declared.every((d) => d.optional) ? 'opcional que no existe' : 'campo que no existe', at, '');
        continue;
      }
      if (actual.some((a) => a.optional) && !declared.some((d) => d.optional)) {
        const v = view(client.checker, declared[0].type);
        if (!v.absent) push('puede faltar', at, 'opcional en el servidor');
      }
      if (declared.length === 1 && actual.length === 1) compare(declared[0].type, actual[0].type, at, push, depth + 1, seen);
    }
  }
}

/** Compara el cuerpo que manda el cliente con el que admite el servidor. */
function compareBody(clientType, dtoType, where, push) {
  const c = view(client.checker, clientType);
  const d = view(apiChecker, dtoType);
  if (c.any || d.any || !c.objects.length || !d.objects.length) return;
  if (indexed(client.checker, c.objects) || indexed(apiChecker, d.objects)) return;
  const mine = fieldsOf(client.checker, c.objects);
  const theirs = fieldsOf(apiChecker, d.objects);
  for (const name of mine.keys()) if (!theirs.has(name)) push('campo que el servidor rechaza', where + '.' + name, 'no está en ' + (d.objects[0].symbol?.name ?? 'el DTO'));
  for (const [name, declared] of theirs) {
    if (declared.some((x) => x.optional) || view(apiChecker, declared[0].type).absent) continue;
    const sent = mine.get(name);
    if (!sent) push('campo obligatorio que no se manda', where + '.' + name, '');
    else if (sent.every((x) => x.optional)) push('obligatorio en el servidor y opcional en el cliente', where + '.' + name, '');
  }
}

let calls = 0;
let compared = 0;
const seenPairs = new Set();
for (const call of client.httpCalls()) {
  calls += 1;
  const returned = client.checker.getTypeAtLocation(call.node);
  const response = client.checker.getTypeArguments(returned)?.[0];
  for (const url of call.urls)
    for (const endpoint of matchEndpoint(call.verb, url)) {
      const id = call.file + ':' + call.line + '|' + endpoint.verb + ' ' + endpoint.path;
      if (seenPairs.has(id)) continue;
      seenPairs.add(id);
      const handler = handlerOf(endpoint);
      if (!handler) continue;
      const signature = apiChecker.getSignatureFromDeclaration(handler);
      const result = apiChecker.getAwaitedType(signature.getReturnType()) ?? signature.getReturnType();
      const problems = [];
      const push = (kind, where, detail) => problems.push({ kind, where, detail });
      const nothing = result.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined);
      const clientNothing = response && response.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.Unknown);
      if (response && !clientNothing && !nothing) compare(response, result, '', push);
      else if (response && !clientNothing && nothing) push('el servidor no responde nada', '', '');
      const body = handler.parameters.find((p) => (ts.getDecorators(p) ?? []).some((d) => d.expression.getText().startsWith('Body(') && !d.expression.getText().includes("'")));
      const sent = ['POST', 'PUT', 'PATCH'].includes(call.verb) ? call.node.arguments[1] : null;
      if (body && sent) compareBody(client.checker.getTypeAtLocation(sent), apiChecker.getTypeAtLocation(body), 'cuerpo', push);
      compared += 1;
      const named = (checker, type) => type && checker.typeToString(type).slice(0, 80);
      report.push({ route: endpoint.verb + ' ' + endpoint.path, client: call.file + ':' + call.line, server: endpoint.file + ':' + endpoint.line, declares: named(client.checker, response), returns: named(apiChecker, result), problems });
    }
}

const count = {};
for (const r of report) for (const p of r.problems) count[p.kind] = (count[p.kind] ?? 0) + 1;
const bad = report.filter((r) => r.problems.length);
console.log(app + ': ' + calls + ' llamadas, ' + compared + ' comparadas con su método, ' + bad.length + ' con alguna diferencia.');
for (const [kind, n] of Object.entries(count).sort((a, b) => b[1] - a[1])) console.log('  ' + String(n).padStart(5) + '  ' + kind);
for (const r of bad) {
  console.log('\n## ' + r.route + '\n   cliente  ' + r.client + '  ' + r.declares + '\n   servidor ' + r.server + '  ' + r.returns);
  for (const p of r.problems) console.log('     - ' + p.kind + ': ' + (p.where || '(raíz)') + (p.detail ? ' — ' + p.detail : ''));
}
if (process.argv[3]) writeFileSync(process.argv[3], JSON.stringify(report, null, 1));
