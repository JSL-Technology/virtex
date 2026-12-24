/** C — pagar un activo fijo comprado con factura: ¿la salida de efectivo aparece en inversión (NIC 7.16.a) o en operación? */
import { persona, lista, paso, datos } from './api.mjs';
const E = 'Conta33';
const o = await persona(E, 'owner');
const A = datos(`cuentas-${E}`);
const out = datos('base');
const id = (c) => A[c]?.id;
const hoy = new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
const flujo = async (t) => {
  const f = (
    await o.get(
      '/financial-reporting/cash-flow-statement?startDate=2026-01-01&endDate=2026-12-31',
    )
  ).json;
  console.log(
    t,
    '· operación',
    f.operating.total,
    '· inversión',
    f.investing.total,
    `(${f.investing.movements.length} líneas)`,
    '· financiación',
    f.financing.total,
    f.financing.movements.map((m) => `${m.code} ${m.amount}`).join(','),
    '· capital de trabajo:',
    f.operating.workingCapitalChanges
      .map((m) => `${m.code} ${m.amount}`)
      .join(' | '),
    '· sin explicar',
    f.unexplainedDifference,
  );
  return f;
};
await flujo('ANTES  ');
paso(
  'Contraseña (cuentas bancarias)',
  await o.post('/auth/step-up', {
    scope: 'manage_bank_accounts',
    password: 'QaVerificador!2026',
  }),
);
const b = await o.post('/treasury/bank-accounts', {
  name: 'QA- Banco operativo',
  bankName: 'QA- Banco',
  accountNumber: 'QA330001',
  currencyCode: 'DOP',
  glAccountId: id('1120'),
});
paso(
  'Cuenta bancaria ligada a 1120',
  b,
  b.ok ? '' : JSON.stringify(b.json).slice(0, 300),
);
out.bank1120 = b.json?.id ?? out.bank1120;
paso(
  'Contraseña (mover fondos)',
  await o.post('/auth/step-up', {
    scope: 'move_funds',
    password: 'QaVerificador!2026',
  }),
);
const g = await o.post('/accounts-payable/payments', {
  paymentDate: hoy,
  bankAccountId: out.bank1120,
  reference: 'QA-TRF-2',
  lines: [{ vendorBillId: out.assetBill, amount: 240000 }],
});
paso(
  'Pago del camión (240,000)',
  g,
  g.ok ? '' : JSON.stringify(g.json).slice(0, 400),
);
await flujo('DESPUÉS');
datos('base', out);
