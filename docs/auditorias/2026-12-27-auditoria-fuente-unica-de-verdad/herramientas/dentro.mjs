// La misma pregunta, dentro de cada lado: servidor contra servidor y cliente contra cliente.
//
//   node dentro.mjs escritores            Tablas que escribe más de un módulo de la API
//   node dentro.mjs lectores              Tablas que leen con SQL módulos que no son su dueño
//   node dentro.mjs estados               Qué estados filtra cada consulta de una misma tabla
//   node dentro.mjs llamadas              Direcciones que piden dos servicios del mismo cliente
//   node dentro.mjs piezas                Quién usa cada pieza de infraestructura (Excel, PDF, cifrado, HTTP…)
//   node dentro.mjs clones ts|html|scss [minimo] [api|web|caja]
//                                         Tramos iguales salvo nombres y valores, en archivos distintos
//
// No decide si es un defecto: da la lista, con archivo y línea.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const ts = createRequire(resolve(root, 'package.json'))('typescript');
const [mode, ...args] = process.argv.slice(2);

const API = 'apps/backend/api/src/app/';
const SIDES = { api: API, web: 'apps/core/client-web/src/', caja: 'apps/pos/src/' };
const tracked = execFileSync('git', ['ls-files', 'apps', 'libs'], { cwd: root, encoding: 'utf8', maxBuffer: 1e8 }).split('\n');
const isTest = (file) => /\.spec\.ts$|\.test\.|\/testing\/|e2e|\/ai-evaluation\//.test(file);
const read = (file) => readFileSync(resolve(root, file), 'utf8');
const lineAt = (text, index) => text.slice(0, index).split('\n').length;
const short = (file) => file.replace(API, 'api/').replace(SIDES.web + 'app/', 'web/').replace(SIDES.caja + 'app/', 'caja/');
const moduleOf = (file) => file.slice(API.length).split('/')[0];
const apiFiles = () => tracked.filter((file) => file.startsWith(API) && file.endsWith('.ts') && !isTest(file) && !file.includes('/migrations/'));
const group = (rows, key) => rows.reduce((map, row) => map.set(key(row), [...(map.get(key(row)) ?? []), row]), new Map());

/** Entidad → tabla y módulo que la declara. */
function entities() {
  const byClass = new Map();
  for (const file of apiFiles()) {
    const text = read(file);
    for (const match of text.matchAll(/@Entity\(\s*(?:\{[^}]*?name:\s*)?['"]?(\w+)?['"]?[^)]*\)[\s\S]{0,1200}?export (?:abstract )?class (\w+)/g)) {
      byClass.set(match[2], { table: match[1] ?? snake(match[2]), owner: moduleOf(file) });
    }
  }
  return byClass;
}
const snake = (name) => name.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase();

/** Cada escritura o lectura en SQL y con el repositorio. */
function accesses() {
  const byClass = entities();
  const byTable = new Map([...byClass.values()].map((entity) => [entity.table, entity]));
  const rows = [];
  for (const file of apiFiles()) {
    const text = read(file);
    const add = (kind, table, index) => {
      const entity = byTable.get(table);
      if (entity) rows.push({ kind, table, owner: entity.owner, module: moduleOf(file), at: `${short(file)}:${lineAt(text, index)}` });
    };
    for (const match of text.matchAll(/\b(INSERT INTO|UPDATE|DELETE FROM)\s+(?:ONLY\s+)?"?(\w+)"?/g)) add('escribe', match[2], match.index);
    for (const match of text.matchAll(/\b(?:FROM|JOIN)\s+"?(\w+)"?/g)) {
      if (!/DELETE\s+$/.test(text.slice(Math.max(0, match.index - 8), match.index))) add('lee', match[1], match.index);
    }
    // `manager.save(Clase, …)`, `getRepository(Clase).update(…)`, y los campos con @InjectRepository(Clase).
    const write = '(?:save|insert|update|delete|upsert|softDelete|remove|increment|decrement|softRemove|restore)';
    for (const match of text.matchAll(new RegExp(`\\.${write}\\(\\s*([A-Z]\\w+)\\b`, 'g'))) if (byClass.has(match[1])) add('escribe', byClass.get(match[1]).table, match.index);
    for (const match of text.matchAll(new RegExp(`getRepository\\(\\s*([A-Z]\\w+)\\s*\\)\\s*\\.${write}\\(`, 'g'))) if (byClass.has(match[1])) add('escribe', byClass.get(match[1]).table, match.index);
    for (const field of text.matchAll(/@InjectRepository\((\w+)(?:,[^)]*)?\)\s*(?:private|protected|public)?\s*(?:readonly\s+)?(\w+)\s*:/g)) {
      if (!byClass.has(field[1])) continue;
      for (const match of text.matchAll(new RegExp(`this\\.${field[2]}\\s*\\.${write}\\(`, 'g'))) add('escribe', byClass.get(field[1]).table, match.index);
    }
  }
  return rows;
}

const print = (rows, limit = 6) => rows.slice(0, limit).forEach((row) => console.log('     ' + row));

if (mode === 'escritores' || mode === 'lectores') {
  const kind = mode === 'escritores' ? 'escribe' : 'lee';
  const foreign = [...group(accesses().filter((row) => row.kind === kind), (row) => row.table)]
    .map(([table, rows]) => ({ table, owner: rows[0].owner, modules: group(rows, (row) => row.module) }))
    .filter(({ owner, modules }) => [...modules.keys()].some((module) => module !== owner))
    .sort((a, b) => b.modules.size - a.modules.size);
  console.log(`${foreign.length} tablas que ${kind} un módulo distinto de su dueño\n`);
  for (const { table, owner, modules } of foreign) {
    console.log(`## ${table} (de ${owner}) — ${[...modules].map(([module, rows]) => `${module} ${rows.length}`).join(', ')}`);
    if (mode === 'escritores') print([...modules].filter(([module]) => module !== owner).flatMap(([, rows]) => rows.map((row) => row.at)), 8);
  }
}

if (mode === 'estados') {
  // Los estados que filtra cada consulta, por tabla: dos conjuntos distintos son dos definiciones de «cuenta».
  const byClass = entities();
  const rows = [];
  for (const file of apiFiles()) {
    const text = read(file);
    for (const match of text.matchAll(/(\w+)?\.?"?status"?\s+(NOT\s+IN|IN|=|<>|!=)\s*(\([^)]{2,160}\)|'[^']+')/gi)) {
      const alias = match[1];
      const before = text.slice(Math.max(0, match.index - 1500), match.index);
      const table = [...before.matchAll(new RegExp(`(?:FROM|JOIN|UPDATE)\\s+"?(\\w+)"?\\s+(?:AS\\s+)?"?${alias ?? '\\w+'}"?\\b`, 'g'))].at(-1)?.[1];
      const values = [...match[3].matchAll(/'([^']+)'/g)].map((value) => value[1]).sort();
      if (values.length) rows.push({ table: table ?? '?', set: `${/NOT|<>|!=/i.test(match[2]) ? 'no ' : ''}${values.join(' + ')}`, at: `${short(file)}:${lineAt(text, match.index)}` });
    }
    for (const match of text.matchAll(/status:\s*(Not\()?\s*(?:In\()?\s*(\[[^\]]{3,300}\]|[A-Z]\w+Status\.\w+)/g)) {
      const values = [...match[2].matchAll(/([A-Z]\w+Status)\.(\w+)/g)];
      if (!values.length) continue;
      const enumName = values[0][1];
      const table = byClass.get(enumName.replace(/Status$/, ''))?.table ?? enumName;
      rows.push({ table, set: `${match[1] ? 'no ' : ''}${values.map((value) => value[2]).sort().join(' + ')}`, at: `${short(file)}:${lineAt(text, match.index)}` });
    }
  }
  for (const [table, all] of [...group(rows, (row) => row.table)].sort((a, b) => b[1].length - a[1].length)) {
    const sets = group(all, (row) => row.set);
    if (sets.size < 2) continue;
    console.log(`## ${table} — ${sets.size} filtros distintos en ${all.length} consultas`);
    for (const [set, uses] of [...sets].sort((a, b) => b[1].length - a[1].length)) console.log(`   ${String(uses.length).padStart(3)}  ${set}    ${uses.slice(0, 4).map((use) => use.at).join('  ')}`);
  }
}

if (mode === 'llamadas') {
  for (const [side, prefix] of [['web', SIDES.web], ['caja', SIDES.caja]]) {
    const rows = [];
    for (const file of tracked.filter((name) => name.startsWith(prefix) && name.endsWith('.ts') && !isTest(name))) {
      const text = read(file);
      const bases = new Map([...text.matchAll(/(?:readonly|const|private|protected)\s+(?:readonly\s+)?(\w+)\s*=\s*(?:`([^`]+)`|'([^']+)')/g)].map((match) => [match[1], match[2] ?? match[3]]));
      const expand = (url, depth = 0) =>
        depth > 3 ? url : url.replace(/\$\{(?:this\.)?(\w+)\}/g, (whole, name) => (bases.has(name) ? expand(bases.get(name), depth + 1) : '{}')).replace(/\$\{[^}]*\}/g, '{}');
      for (const match of text.matchAll(/\bhttp\w*\s*\.?\s*\.(get|post|put|patch|delete)\s*(?:<[\s\S]{0,200}?>)?\(\s*(?:`([^`]+)`|'([^']+)'|this\.(\w+))/g)) {
        const url = expand(match[2] ?? match[3] ?? bases.get(match[4]) ?? '?').replace(/\?.*$/, '').replace(/^\{\}/, '');
        rows.push({ call: `${match[1].toUpperCase()} ${url}`, file, at: `${short(file)}:${lineAt(text, match.index)}` });
      }
    }
    const repeated = [...group(rows, (row) => row.call)].filter(([call, uses]) => !call.endsWith('?') && new Set(uses.map((use) => use.file)).size > 1);
    console.log(`\n${side}: ${rows.length} llamadas; ${repeated.length} direcciones pedidas desde más de un archivo`);
    for (const [call, uses] of repeated.sort((a, b) => b[1].length - a[1].length)) console.log(`   ${call}\n        ${uses.map((use) => use.at).join('\n        ')}`);
  }
}

if (mode === 'piezas') {
  const PIECES = {
    'Excel (exceljs, xlsx)': /from ['"](?:exceljs|xlsx|@e965\/xlsx)['"]|import\(['"](?:exceljs|xlsx)['"]\)/,
    'CSV escrito a mano': /\.join\(['"][,;]['"]\)[\s\S]{0,200}(?:csv|\\n|\\r)/i,
    'PDF (puppeteer, pdfkit, pdf-lib)': /from ['"](?:puppeteer[\w-]*|pdfkit|pdf-lib|jspdf)['"]|import\(['"](?:puppeteer[\w-]*|jspdf)['"]\)/,
    'Cifrado (createCipheriv)': /createCipheriv|createDecipheriv/,
    'Resumen (createHash)': /createHash\(/,
    'Firma (createHmac)': /createHmac\(/,
    'HTTP saliente (fetch, axios)': /\bfetch\(|from ['"]axios['"]|HttpService/,
    'Reintento con espera': /backoff|2 \*\* attempt|Math\.pow\(2/i,
    'Candado (advisory lock)': /pg_(?:try_)?advisory/,
    'Dinero con Intl': /style:\s*['"]currency['"]/,
    'Fecha con Intl': /Intl\.DateTimeFormat|toLocaleDateString|toLocaleString\(/,
    'Fecha recortada (slice(0, 10))': /toISOString\(\)\s*\.(?:slice\(0,\s*10\)|split\(['"]T['"]\))/,
    'Almacén del navegador': /(?:local|session)Storage\.(?:get|set|remove)Item/,
    'Descarga de archivo': /createObjectURL/,
    'Ordenar por nombre (localeCompare)': /localeCompare\(/,
    'Espera al escribir (debounceTime)': /debounceTime\(/,
    'Portapapeles': /clipboard\.writeText/,
  };
  for (const [piece, pattern] of Object.entries(PIECES)) {
    for (const [side, prefix] of Object.entries(SIDES)) {
      const uses = tracked.filter((file) => file.startsWith(prefix) && file.endsWith('.ts') && !isTest(file) && !file.includes('/migrations/')).flatMap((file) => {
        const text = read(file);
        const match = pattern.exec(text);
        return match ? [`${short(file)}:${lineAt(text, match.index)}`] : [];
      });
      if (uses.length > 1) console.log(`## ${piece} · ${side}: ${uses.length}\n     ${uses.join('\n     ')}`);
    }
  }
}

if (mode === 'clones') {
  const [kind = 'ts', minimum = '90', only] = args;
  const MIN = Number(minimum);
  const files = tracked.filter(
    (file) => file.endsWith(`.${kind}`) && !isTest(file) && !/\/migrations\/|\.d\.ts$|\/locales\/|design-system\//.test(file) && (!only || file.startsWith(SIDES[only])),
  );
  // Los símbolos de cada archivo, sin nombres locales ni valores: queda la forma.
  const shape = (file) => {
    const text = read(file);
    const tokens = [];
    if (kind === 'ts') {
      const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, text);
      let depthOfImport = false;
      for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
        if (token === ts.SyntaxKind.ImportKeyword) depthOfImport = true;
        const value = scanner.getTokenText();
        if (!depthOfImport) {
          const literal = token === ts.SyntaxKind.NumericLiteral;
          tokens.push({ value: literal ? '0' : token === ts.SyntaxKind.Identifier && tokens.at(-1)?.value !== '.' ? 'id' : value, index: scanner.getTokenStart() });
        }
        if (depthOfImport && token === ts.SyntaxKind.SemicolonToken) depthOfImport = false;
      }
    } else {
      const clean = text.replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (comment) => comment.replace(/[^\n]/g, ' '));
      for (const match of clean.matchAll(/[\w.$@-]+|[^\s\w]/g)) tokens.push({ value: match[0], index: match.index });
    }
    return { file, text, tokens };
  };
  const shapes = files.map(shape);
  const windows = new Map();
  shapes.forEach(({ tokens }, f) => {
    for (let i = 0; i + MIN <= tokens.length; i += 1) {
      // Se guarda una ventana de cada cinco y se consultan todas: un tramo repetido no se escapa.
      if (i % 5 !== 0) continue;
      let hash = 0;
      for (let j = i; j < i + MIN; j += 1) for (let c = 0; c < tokens[j].value.length; c += 1) hash = (hash * 31 + tokens[j].value.charCodeAt(c)) | 0;
      windows.set(hash, [...(windows.get(hash) ?? []), [f, i]]);
    }
  });
  const clones = [];
  const covered = new Set();
  const same = (a, i, b, j) => shapes[a].tokens[i]?.value !== undefined && shapes[a].tokens[i]?.value === shapes[b].tokens[j]?.value;
  shapes.forEach(({ tokens }, f) => {
    for (let i = 0; i + MIN <= tokens.length; i += 1) {
      let hash = 0;
      for (let j = i; j < i + MIN; j += 1) for (let c = 0; c < tokens[j].value.length; c += 1) hash = (hash * 31 + tokens[j].value.charCodeAt(c)) | 0;
      for (const [g, k] of windows.get(hash) ?? []) {
        if (g <= f || covered.has(`${f}:${g}:${k - i}:${Math.floor(i / MIN)}`)) continue;
        let length = 0;
        while (same(f, i + length, g, k + length)) length += 1;
        if (length < MIN) continue;
        for (let step = Math.floor(i / MIN); step <= Math.floor((i + length) / MIN); step += 1) covered.add(`${f}:${g}:${k - i}:${step}`);
        const at = (n, start) => `${short(shapes[n].file)}:${lineAt(shapes[n].text, shapes[n].tokens[start].index)}`;
        clones.push({ length, a: at(f, i), b: at(g, k) });
      }
    }
  });
  clones.sort((x, y) => y.length - x.length);
  console.log(`${files.length} archivos ${kind}; ${clones.length} pares de tramos iguales de ${MIN} símbolos o más, en archivos distintos\n`);
  for (const { length, a, b } of clones) console.log(`${String(length).padStart(5)}  ${a}  =  ${b}`);
}
