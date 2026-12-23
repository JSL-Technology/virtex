#!/usr/bin/env node
/**
 * A change to the public API that would break an integration fails the build (audit 2026-12-18, R-16;
 * ADR-0017 §1).
 *
 * Compares the committed contract with the one on the base branch, by what a program written against
 * the old one relies on:
 *
 *   - what it sends is still accepted: no operation, parameter or field is taken away, none becomes
 *     required, and no value, type or limit it was allowed is refused now;
 *   - what it reads is still there: no field disappears, stops being always present or changes type,
 *     and nothing that was never null becomes null. The same of the events its endpoints are sent.
 *
 * Adding an operation, an event, an optional field, a field of an answer or a value of an enumeration in an
 * answer is compatible, and the contract tells integrators to expect it. What cannot be done
 * compatibly goes in `/v2`, beside this one.
 *
 *   node tools/verify/public-api-compat.mjs [base ref]     # BASE_REF, or origin/main, by default
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const CONTRACT = 'docs/api/public-api-v1.openapi.json';
const VERBS = ['get', 'post', 'put', 'patch', 'delete'];

/** Every way in which `after` breaks a program written against `before`. */
export function breakingChanges(before, after) {
  const found = [];
  const report = (where, what) => found.push(`${where}: ${what}`);

  for (const [path, item] of Object.entries(before.paths ?? {})) {
    for (const verb of VERBS.filter((candidate) => item[candidate])) {
      const where = `${verb.toUpperCase()} ${path}`;
      const was = item[verb];
      const is = after.paths?.[path]?.[verb];
      if (!is) {
        report(where, 'the operation is gone');
        continue;
      }
      for (const scope of is['x-required-scopes'] ?? []) {
        if (!(was['x-required-scopes'] ?? []).includes(scope)) report(where, `needs a permission it did not (${scope})`);
      }
      compareParameters(where, was.parameters ?? [], is.parameters ?? []);
      compareBody(where, was.requestBody, is.requestBody);
      compareAnswers(where, was.responses ?? {}, is.responses ?? {});
    }
  }
  // An event is the other way round: it is we who send, and they who read.
  for (const [type, { post: was }] of Object.entries(before.webhooks ?? {})) {
    const where = `event ${type}`;
    const is = after.webhooks?.[type]?.post;
    if (!is) {
      report(where, 'is not sent any more');
      continue;
    }
    for (const { name } of was.parameters ?? []) {
      if (!(is.parameters ?? []).some((kept) => kept.name === name)) report(where, `the header ${name} is gone`);
    }
    compareRead(where, was.requestBody.content['application/json'].schema, is.requestBody?.content?.['application/json']?.schema, new Set());
  }
  return found;

  function compareParameters(where, was, is) {
    const named = (list) => new Map(list.map((parameter) => [`${parameter.in}:${parameter.name.toLowerCase()}`, parameter]));
    const [old, now] = [named(was), named(is)];
    for (const [key, parameter] of old) {
      const kept = now.get(key);
      if (!kept) report(where, `the parameter ${parameter.name} is gone`);
      else {
        if (kept.required && !parameter.required) report(where, `the parameter ${parameter.name} became required`);
        compareSent(`${where} ${parameter.name}`, parameter.schema, kept.schema, new Set());
      }
    }
    for (const [key, parameter] of now) if (!old.has(key) && parameter.required) report(where, `the new parameter ${parameter.name} is required`);
  }

  function compareBody(where, was, is) {
    if (!is) {
      if (was) report(where, 'takes no body any more');
      return;
    }
    if (!was) {
      if (is.required) report(where, 'needs a body it did not');
      return;
    }
    if (is.required && !was.required) report(where, 'the body became required');
    for (const [media, { schema }] of Object.entries(was.content ?? {})) {
      const kept = is.content?.[media];
      if (!kept) report(where, `does not take ${media} any more`);
      else compareSent(`${where} body`, schema, kept.schema, new Set());
    }
  }

  function compareAnswers(where, was, is) {
    for (const [status, { content }] of Object.entries(was)) {
      if (!is[status]) {
        // An error that cannot happen any more breaks nobody; a success they expect does.
        if (status.startsWith('2')) report(where, `does not answer ${status} any more`);
        continue;
      }
      for (const [media, { schema }] of Object.entries(content ?? {})) {
        const kept = is[status].content?.[media];
        if (!kept) report(where, `does not answer ${status} as ${media} any more`);
        else compareRead(`${where} ${status}`, schema, kept.schema, new Set());
      }
    }
  }

  /** What a program sends: the new schema has to accept everything the old one did. */
  function compareSent(where, was, is, seen) {
    const [old, now] = [resolve(before, was), resolve(after, is)];
    if (visited(seen, was, is)) return;
    const refused = typesOf(old).filter((type) => !accepts(typesOf(now), type));
    if (refused.length) return report(where, `does not take ${refused.join(' or ')} any more`);
    if (now.enum) {
      const gone = old.enum ? old.enum.filter((value) => !now.enum.includes(value)) : null;
      if (!gone) report(where, 'takes only listed values now');
      else if (gone.length) report(where, `does not take ${gone.join(', ')} any more`);
    }
    if (now.pattern && now.pattern !== old.pattern) report(where, 'has a pattern it did not');
    for (const limit of ['minimum', 'exclusiveMinimum', 'minLength', 'minItems']) {
      if (now[limit] !== undefined && now[limit] > (old[limit] ?? (limit.startsWith('min') && limit !== 'minimum' ? 0 : -Infinity))) report(where, `${limit} is stricter (${old[limit] ?? 'none'} → ${now[limit]})`);
    }
    for (const limit of ['maximum', 'exclusiveMaximum', 'maxLength', 'maxItems']) {
      if (now[limit] !== undefined && now[limit] < (old[limit] ?? Infinity)) report(where, `${limit} is stricter (${old[limit] ?? 'none'} → ${now[limit]})`);
    }
    for (const [name, property] of Object.entries(old.properties ?? {})) {
      const kept = now.properties?.[name];
      if (kept) compareSent(`${where}.${name}`, property, kept, seen);
      else if (now.additionalProperties === false) report(where, `does not take the field ${name} any more`);
    }
    for (const name of now.required ?? []) if (!(old.required ?? []).includes(name)) report(where, `the field ${name} is required now`);
    if (old.items && now.items) compareSent(`${where}[]`, old.items, now.items, seen);
  }

  /** What a program reads: the new schema has to promise everything the old one did. */
  function compareRead(where, was, is, seen) {
    const [old, now] = [resolve(before, was), resolve(after, is)];
    if (visited(seen, was, is)) return;
    const unexpected = typesOf(now).filter((type) => !accepts(typesOf(old), type));
    if (unexpected.length) return report(where, `may be ${unexpected.join(' or ')} now`);
    for (const [name, property] of Object.entries(old.properties ?? {})) {
      const kept = now.properties?.[name];
      if (!kept) report(where, `the field ${name} is gone`);
      else {
        if ((old.required ?? []).includes(name) && !(now.required ?? []).includes(name)) report(where, `the field ${name} is not always there now`);
        compareRead(`${where}.${name}`, property, kept, seen);
      }
    }
    if (old.items && now.items) compareRead(`${where}[]`, old.items, now.items, seen);
  }
}

/** The schema itself: references followed, and «this or null» folded into the schema with null as a type. */
function resolve(document, schema, depth = 0) {
  if (!schema || depth > 20) return {};
  if (schema.$ref) return resolve(document, document.components.schemas[schema.$ref.split('/').pop()], depth + 1);
  const options = schema.anyOf ?? schema.oneOf;
  if (options) {
    const others = options.filter((option) => option.type !== 'null');
    const merged = others.length === 1 ? resolve(document, others[0], depth + 1) : { type: others.flatMap((option) => typesOf(resolve(document, option, depth + 1))) };
    return others.length === options.length ? merged : { ...merged, type: [...typesOf(merged), 'null'] };
  }
  return schema;
}

function typesOf(schema) {
  return schema.type === undefined ? ['anything'] : [schema.type].flat();
}

function accepts(types, type) {
  return types.includes('anything') || types.includes(type) || (type === 'integer' && types.includes('number'));
}

/** A schema that contains itself is compared once. */
function visited(seen, was, is) {
  if (!was?.$ref && !is?.$ref) return false;
  const pair = `${was?.$ref}|${is?.$ref}`;
  if (seen.has(pair)) return true;
  seen.add(pair);
  return false;
}

function main() {
  const base = process.argv[2] ?? (process.env.BASE_REF ? `origin/${process.env.BASE_REF}` : 'origin/main');
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  try {
    git('rev-parse', '--verify', '--quiet', `${base}^{commit}`);
  } catch {
    console.error(`✗ ${base} is not here to compare with. Fetch it: git fetch origin ${base.replace(/^origin\//, '')}`);
    return 1;
  }
  // Asked of the tree, not guessed from a failure: a base that could not be read is not a base without a contract.
  if (!git('ls-tree', '--name-only', base, '--', CONTRACT).trim()) {
    console.log(`✓ ${base} publishes no contract yet: there is nothing to break.`);
    return 0;
  }
  const published = JSON.parse(git('show', `${base}:${CONTRACT}`));
  const broken = breakingChanges(published, JSON.parse(readFileSync(CONTRACT, 'utf8')));
  if (!broken.length) {
    console.log(`✓ The public API keeps every promise of the contract on ${base}.`);
    return 0;
  }
  console.error(`✗ ${broken.length} change(s) would break integrations built on ${base}:\n${broken.map((line) => `  · ${line}`).join('\n')}`);
  console.error('\nMake it compatible (add beside, keep the old one), or publish it in /v2.');
  return 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main();
