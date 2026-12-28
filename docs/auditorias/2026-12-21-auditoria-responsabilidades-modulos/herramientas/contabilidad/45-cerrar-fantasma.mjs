/** C — Conta33P: cuántos pasos cuesta salir del año 2016 que creó una fecha rechazada; luego cerrar 2025 y ver el gasto escondido. */
import { persona, lista, datos } from './api.mjs';
const E = 'Conta33P';
const o = await persona(E, 'owner');
const A = datos(`cuentas-${E}`);
const id = (x) => A[x]?.id;
const J = Object.fromEntries(
  lista((await o.get('/journals')).json).map((j) => [j.code, j.id]),
);
const say = (l, r) =>
  console.log(
    `${l} → HTTP ${r.status} ${r.json?.status ?? ''} ${r.json?.entryNumber ?? ''} ${r.key ?? ''} ${r.ok ? '' : JSON.stringify(r.json?.fieldErrors ?? r.json?.params ?? '').slice(0, 260)}`,
  );
const er = async (t) => {
  const a = (
    await o.get(
      '/financial-reporting/income-statement?startDate=2025-01-01&endDate=2025-12-31',
    )
  ).json;
  const b = (
    await o.get('/financial-reporting/balance-sheet?asOfDate=2025-12-31')
  ).json;
  const n = (
    await o.get('/financial-reporting/balance-sheet?asOfDate=2026-12-31')
  ).json;
  const nr = (
    await o.get(
      '/financial-reporting/income-statement?startDate=2026-01-01&endDate=2026-12-31',
    )
  ).json;
  console.log(
    t,
    '· resultados 2025',
    a.netIncome,
    '· balance 31/12/2025 «Resultado del ejercicio»',
    b.equity.unclosedResult,
    '· balance 31/12/2026',
    n.equity.unclosedResult,
    '· resultados 2026',
    nr.netIncome,
    '· cuadra',
    b.isBalanced,
    n.isBalanced,
  );
};
if (process.argv[2] === 'preparar') {
  say(
    'Vigencia de 5300 desde 2025',
    await o.patch(`/chart-of-accounts/${id('5300')}`, {
      effectiveFrom: '2025-01-01',
      reasonForChange: 'QA- cargar 2025',
    }),
  );
  say(
    'Alquiler de 2025 (30,000) tipificado como cierre',
    await o.post('/journal-entries', {
      date: '2025-07-31',
      description: 'QA- Alquiler de 2025',
      entryType: 'CLOSING_ENTRY',
      journalId: J.GENERAL,
      lines: [
        { accountId: id('5300'), debit: 30000, credit: 0 },
        { accountId: id('1120'), debit: 0, credit: 30000 },
      ],
    }),
  );
  await er('antes de cerrar 2025');
  process.exit(0);
}
const per = lista((await o.get('/accounting/periods')).json).sort((a, b) =>
  a.startDate.localeCompare(b.startDate),
);
let n = 0;
for (const y of ['2016', '2025']) {
  let ok = 0;
  for (const p of per.filter(
    (x) => x.startDate.startsWith(y) && x.status !== 'CLOSED',
  )) {
    const r = await o.post('/accounting/close-period', { periodId: p.id });
    n += 1;
    if (!r.ok) {
      say(`   cerrar ${p.startDate.slice(0, 7)}`, r);
      break;
    }
    ok += 1;
  }
  console.log(`meses de ${y} cerrados: ${ok}`);
}
const fy = lista((await o.get('/accounting/fiscal-years')).json).sort((a, b) =>
  a.startDate.localeCompare(b.startDate),
);
for (const y of fy.filter((x) => !x.startDate.startsWith('2026'))) {
  const rd = await o.get(`/accounting/year-end-close/${y.id}/readiness`);
  console.log(
    `ejercicio ${y.startDate.slice(0, 4)}: ¿listo?`,
    rd.json?.canClose,
    'resultado que traspasará',
    JSON.stringify(rd.json?.result ?? rd.json?.preview),
  );
  const r = await o.post('/accounting/year-end-close', { fiscalYearId: y.id });
  say(`   cierre anual ${y.startDate.slice(0, 4)}`, r);
  n += 1;
}
console.log('operaciones necesarias:', n);
await er('después de cerrar 2025');
const bc = (
  await o.get(
    '/financial-reporting/trial-balance?startDate=2026-01-01&endDate=2026-12-31',
  )
).json;
const f = bc.rows.find((r) => r.code === '5300');
console.log(
  'Balanza 2026, cuenta 5300 (gasto) saldo inicial:',
  f?.openingDebit,
  '· final:',
  f?.closingDebit,
);
