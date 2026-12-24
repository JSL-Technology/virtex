/**
 * C — «El presupuesto no ve el gasto con centro de costo». Modo «bloquear», presupuesto de diciembre para 5400 = 10,000 sin dimensiones.
 * El Contador registra 9,000 dos veces con centro de costo y una vez sin él.
 */
import { persona, lista, paso, datos } from './api.mjs';
const E = 'Conta33';
const p = await persona(E, 'accountant');
const o = await persona(E, 'owner');
const A = datos(`cuentas-${E}`);
const id = (c) => A[c].id;
const J = Object.fromEntries(
  lista((await p.get('/journals')).json).map((j) => [j.code, j.id]),
);
const modo = await o.patch('/organizations/settings/accounting', {
  policies: { budgetControlMode: 'BLOCK' },
});
console.log(
  'modo de control → HTTP',
  modo.status,
  modo.key ?? '',
  modo.ok ? '' : JSON.stringify(modo.json).slice(0, 400),
);
const b = await o.post('/budgets', {
  name: 'QA- Presupuesto de diciembre',
  period: '2026-12',
  lines: [
    { accountId: id('5400'), amount: 10000 },
    { accountId: id('4100'), amount: 200000 },
  ],
});
console.log('presupuesto → HTTP', b.status, b.key ?? '');
const gasto = (monto, dims, t) =>
  p.post('/journal-entries', {
    date: '2026-12-12',
    description: `QA- Electricidad ${monto} ${dims ? 'centro ADM' : 'sin centro'}`,
    journalId: J.GENERAL,
    ...(t ? { entryType: t } : {}),
    lines: [
      {
        accountId: id('5400'),
        debit: monto,
        credit: 0,
        ...(dims ? { dimensions: { 'Centro de Costo': 'ADM' } } : {}),
      },
      { accountId: id('1120'), debit: 0, credit: monto },
    ],
  });
for (const [m, d, t] of [
  [9000, true],
  [9000, true],
  [9000, false],
  [9000, false],
  [9000, false, 'SYSTEM_GENERATED'],
]) {
  const r = await gasto(m, d, t);
  console.log(
    `gasto ${m} ${d ? 'con centro ADM' : 'sin centro'}${t ? ' entryType=' + t : ''} → HTTP ${r.status} ${r.json?.status ?? ''} ${r.key ?? ''} ${r.ok ? '' : JSON.stringify(r.json?.params ?? r.json?.messageParams ?? {})}`,
  );
}
const v = await o.get(`/budgets/${b.json?.id}/vs-actual`);
console.log('presupuesto contra real:', JSON.stringify(v.json).slice(0, 900));
const va = await o.get('/budgets/variance?from=2026-12&to=2026-12');
console.log(
  'análisis de variaciones → HTTP',
  va.status,
  JSON.stringify(va.json).slice(0, 1200),
);
datos('presupuesto', { id: b.json?.id });
