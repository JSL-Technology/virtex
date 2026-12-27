/**
 * What a client says the API answers, against what the API answers.
 *
 * The compiler opens both sides, joins each HTTP call with the method that serves it, and compares the
 * two types field by field, as they travel: a date travels as text, and what is undefined does not.
 */
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { readApiRoutes } from './api-routes.mjs';
import { openClient } from './client-program.mjs';

/** The API's side, opened once for every client compared with it. */
export function openApi(root, ts = createRequire(join(root, 'package.json'))('typescript')) {
  const directory = join(root, 'apps/backend/api');
  const parsed = ts.parseJsonConfigFileContent(ts.readConfigFile(join(directory, 'tsconfig.app.json'), ts.sys.readFile).config, ts.sys, directory);
  const program = ts.createProgram({ rootNames: parsed.fileNames, options: { ...parsed.options, noEmit: true, skipLibCheck: true } });
  const { matchEndpoint } = readApiRoutes(root, ts);

  /** The controller's method behind a route. */
  const handlerOf = (endpoint) => {
    const source = program.getSourceFile(join(root, endpoint.file));
    let found = null;
    const visit = (node) => {
      if (ts.isMethodDeclaration(node) && node.name.getText(source) === endpoint.handler) found ??= node;
      ts.forEachChild(node, visit);
    };
    if (source) visit(source);
    return found;
  };
  return { ts, checker: program.getTypeChecker(), matchEndpoint, handlerOf };
}

const OPAQUE = new Set(['Buffer', 'StreamableFile', 'Blob', 'ArrayBuffer', 'Observable', 'ReadableStream', 'FormData', 'File']);
const DEPTH = 5;

/**
 * Every call of `app` with the method that answers it, and the differences between the two: each
 * `{ kind, where, server, client }`, where `server` and `client` are what that side declares there.
 */
export function compareWithApi(root, api, app) {
  const { ts } = api;
  // A client that compiles without `strict` would otherwise hide every `null` it declares.
  const client = openClient(root, ts, app, { strictNullChecks: true });

  /** The shape a type travels with, one level at a time. */
  const view = (checker, type) => {
    const out = { any: false, empty: false, absent: false, kinds: new Set(), values: new Set(), objects: [], arrays: [] };
    for (const part of type.isUnion() ? type.types : [type]) {
      const f = part.flags;
      if (f & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) out.any = true;
      else if (f & ts.TypeFlags.Null) out.empty = true;
      else if (f & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) out.absent = true;
      else if (part.isStringLiteral()) out.values.add(part.value);
      else if (f & ts.TypeFlags.StringLike) {
        if (typeof part.value === 'string') out.values.add(part.value);
        else out.kinds.add('text');
      } else if (f & ts.TypeFlags.NumberLike) out.kinds.add('number');
      else if (f & ts.TypeFlags.BooleanLike) out.kinds.add('yes/no');
      else if (f & ts.TypeFlags.TypeParameter) out.any = true;
      else if (f & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) {
        const name = part.symbol?.name;
        if (name === 'Date') out.kinds.add('text');
        else if (OPAQUE.has(name)) out.any = true;
        else if (checker.isArrayType(part) || checker.isTupleType(part)) out.arrays.push(checker.getTypeArguments(part)[0]);
        else if (part.getCallSignatures().length) out.absent = true;
        else if (part.getProperty('toJSON')) out.any = true;
        else out.objects.push(part);
      } else out.any = true;
    }
    return out;
  };

  const fieldsOf = (checker, objects) => {
    const fields = new Map();
    for (const object of objects.filter((one) => one.symbol?.name !== 'Object')) {
      for (const property of checker.getPropertiesOfType(object)) {
        const type = checker.getTypeOfSymbolAtLocation(property, property.valueDeclaration ?? property.declarations?.[0]);
        if (type.getCallSignatures().length && !type.isUnion()) continue;
        const known = fields.get(property.name) ?? [];
        known.push({ type, optional: Boolean(property.flags & ts.SymbolFlags.Optional) });
        fields.set(property.name, known);
      }
    }
    return fields;
  };
  const indexed = (checker, objects) => objects.some((object) => checker.getIndexInfosOfType(object).length > 0);
  const kindsOf = (shape) => [
    ...new Set([...shape.kinds, ...(shape.values.size ? ['text'] : []), ...(shape.objects.length ? ['object'] : []), ...(shape.arrays.length ? ['list'] : [])]),
  ];

  /** The answer the client declares against the one the server gives. */
  const compare = (clientType, serverType, where, push, depth = 0, seen = new Set()) => {
    if (!clientType || !serverType || depth > DEPTH) return;
    const c = view(client.checker, clientType);
    const s = view(api.checker, serverType);
    if (c.any || s.any) {
      if (depth === 0) push(c.any ? 'client-untyped' : 'server-untyped', where);
      return;
    }
    if (s.empty && !c.empty && depth > 0) push('may-be-null', where);
    const expected = kindsOf(c);
    for (const kind of kindsOf(s)) if (expected.length && !expected.includes(kind)) push('other-type', where, [kind], expected);
    if (c.values.size && !c.kinds.has('text')) {
      if (s.kinds.has('text')) push('list-only-in-client', where, ['text'], [...c.values]);
      const unknown = [...s.values].filter((value) => !c.values.has(value));
      if (unknown.length) push('unknown-value', where, unknown, [...c.values]);
      const never = [...c.values].filter((value) => !s.values.has(value));
      if (never.length && s.values.size && !s.kinds.has('text')) push('value-never-sent', where, [...s.values], never);
    }
    if (c.arrays.length && s.arrays.length) compare(c.arrays[0], s.arrays[0], `${where}[]`, push, depth + 1, seen);
    if (!c.objects.length || !s.objects.length) return;
    const pair = `${c.objects.map((one) => one.id).join()}|${s.objects.map((one) => one.id).join()}`;
    if (seen.has(pair)) return;
    seen.add(pair);
    if (indexed(client.checker, c.objects) || indexed(api.checker, s.objects)) return;
    const theirs = fieldsOf(api.checker, s.objects);
    for (const [name, declared] of fieldsOf(client.checker, c.objects)) {
      const actual = theirs.get(name);
      const at = where ? `${where}.${name}` : name;
      if (!actual) {
        push(declared.every((one) => one.optional) ? 'optional-field-not-sent' : 'field-not-sent', at);
        continue;
      }
      if (actual.some((one) => one.optional) && !declared.some((one) => one.optional) && !view(client.checker, declared[0].type).absent) push('may-be-missing', at);
      if (declared.length === 1 && actual.length === 1) compare(declared[0].type, actual[0].type, at, push, depth + 1, seen);
    }
  };

  /** The body the client sends against the one the server takes. */
  const compareBody = (clientType, dtoType, where, push) => {
    const c = view(client.checker, clientType);
    const d = view(api.checker, dtoType);
    if (c.any || d.any || !c.objects.length || !d.objects.length) return;
    if (indexed(client.checker, c.objects) || indexed(api.checker, d.objects)) return;
    const mine = fieldsOf(client.checker, c.objects);
    const theirs = fieldsOf(api.checker, d.objects);
    for (const name of mine.keys()) if (!theirs.has(name)) push('field-refused', `${where}.${name}`);
    for (const [name, declared] of theirs) {
      if (declared.some((one) => one.optional) || view(api.checker, declared[0].type).absent) continue;
      const sent = mine.get(name);
      if (!sent) push('required-not-sent', `${where}.${name}`);
      else if (sent.every((one) => one.optional)) push('required-sent-as-optional', `${where}.${name}`);
    }
  };

  const pairs = [];
  let calls = 0;
  const done = new Set();
  const named = (checker, type) => (type ? checker.typeToString(type).slice(0, 80) : '');
  const isBody = (parameter) => (ts.getDecorators(parameter) ?? []).some((one) => /^Body\((?!['"])/.test(one.expression.getText()));
  for (const call of client.httpCalls()) {
    calls += 1;
    const response = client.checker.getTypeArguments(client.checker.getTypeAtLocation(call.node))?.[0];
    for (const url of call.urls) {
      for (const endpoint of api.matchEndpoint(call.verb, url)) {
        const id = `${call.file}:${call.line}|${endpoint.verb} ${endpoint.path}`;
        const handler = done.has(id) ? null : api.handlerOf(endpoint);
        done.add(id);
        if (!handler) continue;
        const returned = api.checker.getSignatureFromDeclaration(handler).getReturnType();
        const result = api.checker.getAwaitedType(returned) ?? returned;
        const problems = [];
        const push = (kind, where, server = [], mine = []) => problems.push({ kind, where, server, client: mine });
        const silent = ts.TypeFlags.Void | ts.TypeFlags.Undefined;
        if (response && !(response.flags & (silent | ts.TypeFlags.Unknown))) {
          if (result.flags & silent) push('server-answers-nothing', '');
          else compare(response, result, '', push);
        }
        const body = handler.parameters.find(isBody);
        const sent = ['POST', 'PUT', 'PATCH'].includes(call.verb) ? call.node.arguments[1] : null;
        if (body && sent) compareBody(client.checker.getTypeAtLocation(sent), api.checker.getTypeAtLocation(body), 'body', push);
        pairs.push({
          route: `${endpoint.verb} ${endpoint.path}`,
          client: `${call.file}:${call.line}`,
          server: `${endpoint.file}:${endpoint.line}`,
          declares: named(client.checker, response),
          returns: named(api.checker, result),
          problems,
        });
      }
    }
  }
  return { calls, pairs };
}
