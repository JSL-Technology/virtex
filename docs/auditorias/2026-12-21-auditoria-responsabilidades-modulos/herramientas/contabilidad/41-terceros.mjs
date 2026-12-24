/** C — cuentas de control: Clientes (1130) y Proveedores (2110) en el mayor contra lo que dicen los auxiliares. */
import { persona, lista, datos } from './api.mjs';
const E = 'Conta33';
const o = await persona(E, 'owner');
const A = datos(`cuentas-${E}`);
const out = datos('base');
const id = (c) => A[c]?.id;
const bc = (
  await o.get(
    '/financial-reporting/trial-balance?startDate=2026-01-01&endDate=2026-12-31',
  )
).json;
const fila = (c) => bc.rows.find((r) => r.code === c);
const m = fila('1130');
const s = fila('2110');
console.log(
  'Mayor 1130 Clientes:',
  m?.closingDebit - m?.closingCredit,
  '· Mayor 2110 Proveedores:',
  s?.closingCredit - s?.closingDebit,
);
for (const u of [
  '/customer-payments/aging',
  '/invoices/aging',
  '/reports/aging/receivables',
  '/customers/aging',
  '/accounts-payable/aging',
  '/reports/aging/payables',
]) {
  const r = await o.get(u);
  if (r.status !== 404)
    console.log(u, r.status, r.key ?? '', JSON.stringify(r.json).slice(0, 420));
}
