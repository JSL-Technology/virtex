// Cargas hechas a mano que se pueden pedir otra vez sin anular la anterior: gana la última respuesta en
// llegar, no la última en pedirse.
//
//   node carreras.mjs [todas]
//
// Cuenta los métodos `load…`, `reload…`, `refresh…` y `fetch…` del cliente que se suscriben ellos mismos.
// «Protegida» es la que anula o descarta la respuesta vieja (switchMap, unsubscribe, contador…).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const SIDE = 'apps/core/client-web/src/app/';
const files = execFileSync('git', ['ls-files', SIDE], { cwd: root, encoding: 'utf8', maxBuffer: 1e8 })
  .split('\n')
  .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'));
const METHOD = /\n {2}(?:protected |private |public )?(?:async )?((?:load|reload|refresh|fetch)\w*)\([^)]*\)[^{\n]*\{([\s\S]*?)\n {2}\}/g;
const GUARD = /switchMap|unsubscribe\(\)|sequence|\brequest(?:Id)?\b|token|latest|\+\+|stale|generation|\bturn\b|takeUntil\(/;
const times = (text, name) => text.split(`${name}(`).length - 1;

let guarded = 0;
let total = 0;
const open = [];
for (const file of files) {
  const text = readFileSync(resolve(root, file), 'utf8');
  const view = resolve(root, file.replace(/\.ts$/, '.html'));
  const template = existsSync(view) ? readFileSync(view, 'utf8') : '';
  for (const match of text.matchAll(METHOD)) {
    const [, name, body] = match;
    if (!body.includes('.subscribe(')) continue;
    total += 1;
    if (GUARD.test(body)) guarded += 1;
    else {
      const callers = times(text, `this.${name}`) + times(template, name);
      if (callers > 1) open.push(`${file.slice(SIDE.length)}:${text.slice(0, match.index).split('\n').length + 1}  ${name}, desde ${callers} sitios`);
    }
  }
}
console.log(`${total} cargas a mano; ${guarded} protegidas; ${open.length} se piden desde más de un sitio sin protección`);
if (process.argv[2] === 'todas') for (const row of open) console.log(`   ${row}`);
