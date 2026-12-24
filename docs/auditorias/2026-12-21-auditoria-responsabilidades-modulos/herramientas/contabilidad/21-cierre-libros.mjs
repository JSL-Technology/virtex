/** C — lista de cierre, mayor sin movimientos y mayor cortado, por la API. */
import { persona, lista, datos } from './api.mjs';
const E = 'Conta33';
const o = await persona(E, 'owner');
const A = datos(`cuentas-${E}`);
const id = (c) => A[c]?.id;
const periodos = lista((await o.get('/accounting/periods')).json);
const enero = periodos.find((x) => x.startDate?.startsWith('2026-01'));
const ch = (await o.get(`/accounting/periods/${enero.id}/closing-checklist`))
  .json;
console.log('LISTA DE CIERRE DE ENERO 2026');
const pr = (x) => JSON.stringify(x).slice(0, 460);
for (const t of ch.tasks ?? ch.items ?? ch.checks ?? [])
  console.log('  ', pr(t));
console.log(
  '  claves:',
  Object.keys(ch).join(', '),
  pr({ ...ch, tasks: undefined, items: undefined, checks: undefined }),
);
const gl = async (code, a, b, more = '') =>
  (
    await o.get(
      `/accounting/ledgers/general-ledger?accountId=${id(code)}&startDate=${a}&endDate=${b}${more}`,
    )
  ).json;
const m = await gl('1120', '2026-01-01', '2026-12-31');
const { lines, entries, rows, ...resto } = m;
const L = lines ?? entries ?? rows ?? [];
console.log(
  'MAYOR DE BANCOS (1120) 2026 como lo pide la pantalla:',
  JSON.stringify(resto).slice(0, 700),
);
console.log(
  '  líneas recibidas:',
  L.length,
  'suma débitos',
  L.reduce((s, x) => s + Number(x.debit), 0),
  'suma créditos',
  L.reduce((s, x) => s + Number(x.credit), 0),
);
console.log('  una línea:', JSON.stringify(L[0]).slice(0, 500));
const v = await gl('1210', '2026-08-01', '2026-08-31');
console.log(
  'MAYOR DE 1210 EN AGOSTO, SIN MOVIMIENTOS:',
  JSON.stringify({ ...v, lines: undefined, entries: undefined }).slice(0, 500),
);
datos('periodos', { enero: enero.id });
