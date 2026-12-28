/** Tiempo de respuesta de cada informe (mediana de 5) sobre la copia con volumen. */
import { persona, datos } from '../contabilidad/api.mjs';
const E = 'Conta33P';
const o = await persona(E, 'owner');
const id = datos(`cuentas-${E}`)['1120'].id;
const Y = 'startDate=2026-01-01&endDate=2026-12-31';
const rutas = {
  'Balance general': '/financial-reporting/balance-sheet?asOfDate=2026-12-31',
  'Estado de resultados (año)': `/financial-reporting/income-statement?${Y}`,
  'Estado de resultados (un mes)':
    '/financial-reporting/income-statement?startDate=2026-11-01&endDate=2026-11-30',
  'Balanza (año)': `/financial-reporting/trial-balance?${Y}`,
  'Flujo de efectivo (año)': `/financial-reporting/cash-flow-statement?${Y}`,
  'Libro mayor de Bancos (un mes)': `/accounting/ledgers/general-ledger?accountId=${id}&startDate=2026-11-01&endDate=2026-11-30`,
  'Asientos (página 1)': '/journal-entries?page=1&pageSize=50',
  'Asientos (buscar un texto)':
    '/journal-entries?page=1&pageSize=50&search=volumen%209',
  'Plan de cuentas': '/chart-of-accounts',
  Dimensiones: '/dimensions',
};
const fila = {};
for (const [n, u] of Object.entries(rutas)) {
  const t = [];
  let kb = 0;
  for (let i = 0; i < 5; i += 1) {
    const a = performance.now();
    const r = await o.get(u);
    t.push(performance.now() - a);
    if (!r.ok) {
      console.log(n, 'HTTP', r.status, r.key);
      break;
    }
    kb = r.text.length / 1024;
  }
  t.sort((x, y) => x - y);
  fila[n] = `${Math.round(t[2])} ms · ${kb.toFixed(0)} KB`;
}
console.log(process.argv[2], JSON.stringify(fila, null, 1));
