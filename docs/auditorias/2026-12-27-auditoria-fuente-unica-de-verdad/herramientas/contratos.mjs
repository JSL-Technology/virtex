// Lo que el cliente cree que la API responde, contra lo que la API responde: el listado completo.
//
// La comparación vive en `tools/verify/support/wire-contracts.mjs`, que es también la de la puerta
// `verify:wire-contracts`. Aquí solo se cuenta y se escribe en español.
//
//   node contratos.mjs [carpeta de la aplicación] [salida.json]
import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const { compareWithApi, openApi } = await import(path.join(root, 'tools/verify/support/wire-contracts.mjs'));
const app = process.argv[2] ?? 'apps/core/client-web';

const NAMES = {
  'list-only-in-client': 'lista cerrada solo en el cliente',
  'unknown-value': 'valor desconocido',
  'value-never-sent': 'valor que nunca llega',
  'other-type': 'otro tipo',
  'may-be-null': 'puede venir vacío',
  'may-be-missing': 'puede faltar',
  'field-not-sent': 'campo que no existe',
  'optional-field-not-sent': 'opcional que no existe',
  'server-answers-nothing': 'el servidor no responde nada',
  'client-untyped': 'cliente sin tipo',
  'server-untyped': 'servidor sin tipo',
  'field-refused': 'campo que el servidor rechaza',
  'required-not-sent': 'campo obligatorio que no se manda',
  'required-sent-as-optional': 'obligatorio en el servidor y opcional en el cliente',
};

const { calls, pairs } = compareWithApi(root, openApi(root), app);
const count = {};
for (const pair of pairs) for (const { kind } of pair.problems) count[kind] = (count[kind] ?? 0) + 1;
const different = pairs.filter((pair) => pair.problems.length);
console.log(`${app}: ${calls} llamadas, ${pairs.length} comparadas con su método, ${different.length} con alguna diferencia.`);
for (const [kind, n] of Object.entries(count).sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(5)}  ${NAMES[kind]}`);
for (const pair of different) {
  console.log(`\n## ${pair.route}\n   cliente  ${pair.client}  ${pair.declares}\n   servidor ${pair.server}  ${pair.returns}`);
  for (const { kind, where, server, client } of pair.problems) {
    const sides = server.length || client.length ? ` — servidor: ${server.join(', ')}; cliente: ${client.join(', ')}` : '';
    console.log(`     - ${NAMES[kind]}: ${where || '(raíz)'}${sides}`);
  }
}
if (process.argv[3]) writeFileSync(process.argv[3], JSON.stringify(pairs, null, 1));
