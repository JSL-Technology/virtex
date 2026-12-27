/**
 * Valores por omisión de la configuración: el esquema contra el código, el ejemplo y el despliegue.
 *
 * Uso: node configuracion.mjs
 *
 * `config/env.validation.ts` declara cada variable con su valor por omisión. Aquí se busca el mismo
 * nombre con OTRO valor escrito a mano: al leerlo en el código (`config.get('X', valor)`,
 * `config.get('X') ?? valor`, `process.env['X'] || valor`), en `.env.example` y en Terraform.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('../../../../', import.meta.url).pathname;
const SKIP = new Set(['node_modules', 'dist', 'migrations', '.angular', 'testing']);

function files(dir, test) {
  return readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name)) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path, test);
    return test(path) ? [path] : [];
  });
}

const schemaFile = join(ROOT, 'apps/backend/api/src/app/config/env.validation.ts');
const schemaText = readFileSync(schemaFile, 'utf8');
const lines = schemaText.split('\n');

/** Nombre → { line, omision } leído del esquema: la entrada llega hasta la clave siguiente. */
const schema = new Map();
const keyAt = [];
lines.forEach((line, index) => {
  const match = line.match(/^\s{2,}([A-Z][A-Z0-9_]+):/);
  if (match) keyAt.push([match[1], index]);
});
keyAt.forEach(([name, start], position) => {
  const end = keyAt[position + 1]?.[1] ?? Math.min(start + 30, lines.length);
  const body = lines.slice(start, end).join('\n').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  const omission = body.match(/\.default\(\s*([^)]*?)\s*\)/)?.[1];
  schema.set(name, { line: start + 1, omission });
});

const norm = (value) => {
  if (value === undefined || value === null) return undefined;
  const text = String(value).trim().replace(/^['"`]|['"`],?$/g, '').replace(/(?<=\d)_(?=\d)/g, '');
  return text === '' ? undefined : text;
};

const found = [];
const PATTERNS = [
  /\bget(?:<[^>]*>)?\(\s*'([A-Z][A-Z0-9_]+)'\s*,\s*([^(){}]+?)\)/g,
  /\bget(?:<[^>]*>)?\(\s*'([A-Z][A-Z0-9_]+)'\s*\)\s*(?:\?\?|\|\|)\s*([^,;)\n]+)/g,
  /process\.env(?:\.|\[')([A-Z][A-Z0-9_]+)(?:'\])?\s*(?:\?\?|\|\|)\s*([^,;)\n]+)/g,
];
for (const file of files(join(ROOT, 'apps/backend/api/src'), (path) => path.endsWith('.ts') && !path.endsWith('.spec.ts') && path !== schemaFile)) {
  const text = readFileSync(file, 'utf8');
  for (const pattern of PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      found.push({ name: match[1], value: match[2].trim(), at: `${relative(ROOT, file)}:${text.slice(0, match.index).split('\n').length}` });
    }
  }
}

console.log(`Esquema: ${schema.size} variables, ${[...schema.values()].filter((item) => item.omission !== undefined).length} con valor por omisión.`);
const repeated = found.filter((item) => schema.has(item.name));
console.log(`Omisiones escritas otra vez al leer: ${repeated.length} (${new Set(repeated.map((item) => item.name)).size} variables).`);
console.log('\n== Con un valor distinto del que declara el esquema');
for (const item of repeated) {
  const declared = schema.get(item.name);
  const left = norm(declared.omission);
  const right = norm(item.value);
  if (left === right) continue;
  console.log(`   ${item.name}: esquema ${declared.omission ?? '(ninguno)'} (env.validation.ts:${declared.line}); código ${item.value} (${item.at})`);
}

console.log('\n== .env.example contra el esquema');
readFileSync(join(ROOT, '.env.example'), 'utf8').split('\n').forEach((line, index) => {
  const match = line.match(/^(#\s?)?([A-Z][A-Z0-9_]+)=(.*)$/);
  if (!match) return;
  const [, , name, raw] = match;
  if (!schema.has(name)) return void console.log(`   ${name}: está en .env.example:${index + 1} y no en el esquema`);
  const declared = norm(schema.get(name).omission);
  const value = norm(raw.replace(/\s+#.*$/, ''));
  if (declared !== undefined && value !== undefined && declared !== value) console.log(`   ${name}: esquema ${declared}; ejemplo ${value} (.env.example:${index + 1})`);
});
const example = readFileSync(join(ROOT, '.env.example'), 'utf8');
const missing = [...schema.keys()].filter((name) => !new RegExp(`^#?\\s?${name}=`, 'm').test(example));
console.log(`\n== En el esquema y no en .env.example: ${missing.length}\n   ${missing.join(' ')}`);
