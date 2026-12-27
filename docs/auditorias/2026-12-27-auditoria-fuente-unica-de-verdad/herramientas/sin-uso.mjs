// Lo que se exporta y nadie nombra. Una copia que ya no usa nadie es la que alguien vuelve a usar.
//
//   node sin-uso.mjs api|web|caja
//
// «Nadie» es: ningún otro archivo de esa aplicación ni de `libs`, sin contar las pruebas. Las clases que Nest o
// Angular encuentran por su decorador se cuentan igual: un servicio que solo aparece en la lista de
// proveedores de su módulo sale como «solo registrado».
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const SIDES = { api: 'apps/backend/api/src/app/', web: 'apps/core/client-web/src/app/', caja: 'apps/pos/src/app/' };
const prefix = SIDES[process.argv[2] ?? 'web'];
const files = execFileSync('git', ['ls-files', 'apps', 'libs', 'tools'], { cwd: root, encoding: 'utf8', maxBuffer: 1e8 })
  .split('\n')
  .filter((file) => /\.(ts|html|mjs|cts)$/.test(file) && !/\.d\.ts$/.test(file))
  // Solo este lado y lo común: el mismo nombre en la otra aplicación es otra cosa.
  .filter((file) => file.startsWith(prefix.replace(/src\/app\/$/, '')) || /^(libs|tools)\//.test(file));
const isTest = (file) => /\.spec\.ts$|\/testing\/|e2e/.test(file);

const words = new Map(); // palabra → archivos que la nombran
const texts = new Map();
for (const file of files) {
  const text = readFileSync(resolve(root, file), 'utf8');
  texts.set(file, text);
  // Un nombre citado en un comentario no es un uso.
  const code = text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|\s)\/\/[^\n]*/g, ' ');
  for (const word of new Set(code.match(/[A-Za-z_$][\w$]*/g) ?? [])) words.set(word, (words.get(word) ?? []).concat(file));
}

const nobody = [];
const onlyRegistered = [];
const onlyTests = [];
for (const file of files.filter((name) => name.startsWith(prefix) && name.endsWith('.ts') && !isTest(name) && !/\/migrations\/|index\.ts$/.test(name))) {
  const text = texts.get(file);
  for (const match of text.matchAll(/^export (?:abstract )?(?:async )?(class|function|const|interface|type|enum) (\w+)/gm)) {
    const [, kind, name] = match;
    const inside = text.match(new RegExp(`\\b${name}\\b`, 'g')).length;
    const others = words.get(name).filter((other) => other !== file && !/index\.ts$/.test(other));
    const used = others.filter((other) => !isTest(other));
    const at = `${file.slice(prefix.length)}:${text.slice(0, match.index).split('\n').length}  ${kind} ${name}`;
    if (!used.length && inside === 1) (others.length ? onlyTests : nobody).push(at);
    else if (kind === 'class' && used.length && /@Injectable/.test(text.slice(Math.max(0, match.index - 400), match.index)) && used.every((other) => /\.module\.ts$/.test(other))) {
      if (!/@(?:Cron|OnEvent|Processor|EventSubscriber|Interval|SubscribeMessage|Catch)\b|OnModuleInit|OnApplicationBootstrap|implements \w*(?:Provider|Strategy|Handler|Interceptor|Guard|Adapter|Subscriber)|\.register\(/.test(text)) onlyRegistered.push(at);
    }
  }
}
for (const [title, rows] of [['No los nombra nadie', nobody], ['Solo los nombran las pruebas', onlyTests], ['Servicios registrados que nadie inyecta', onlyRegistered]]) {
  console.log(`\n${title}: ${rows.length}`);
  for (const row of rows) console.log(`   ${row}`);
}
