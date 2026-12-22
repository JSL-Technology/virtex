/** Contabilidad 2b — completa los documentos que pedían volver a escribir la contraseña o tenían un campo distinto. */
import { persona, lista, paso, datos } from './api.mjs';
const E = 'Conta33';
const p = await persona(E, 'owner');
const A = datos(`cuentas-${E}`);
const out = datos('base');
const id = (code) => A[code]?.id;
const dia = (d) =>
  new Date(Date.now() - 4 * 3600e3 + d * 864e5).toISOString().slice(0, 10);
const hoy = dia(0);
paso(
  'Contraseña otra vez (mover fondos)',
  await p.post('/auth/step-up', {
    scope: 'move_funds',
    password: 'QaVerificador!2026',
  }),
);
const banco = paso(
  'Cuenta bancaria «QA- Banco operativo»',
  await p.post('/treasury/bank-accounts', {
    name: 'QA- Banco operativo',
    bankName: 'QA- Banco',
    accountNumber: 'QA330001',
    currency: 'DOP',
    type: 'CHECKING',
    glAccountId: id('1120'),
  }),
);
if (!banco?.id) {
  const r = await p.get('/treasury/banks');
  console.log(
    'bancos',
    r.status,
    JSON.stringify(
      lista(r.json)
        .slice(0, 3)
        .map((b) => ({ id: b.id, name: b.name })),
    ),
  );
}
const cajas = lista((await p.get('/treasury/bank-accounts')).json);
const caja = banco?.id ? banco : cajas[0];
out.bankAccount = caja.id;
const c = await p.post('/customer-payments', {
  customerId: out.customer,
  paymentDate: hoy,
  bankAccountId: caja.id,
  amountReceived: 10000,
  lines: [{ invoiceId: out.invoice, amount: 10000 }],
});
paso(
  'Cobro parcial (10,000)',
  c,
  c.ok ? '' : JSON.stringify(c.json?.errors ?? c.json).slice(0, 400),
);
const b = await p.post('/accounts-payable', {
  vendorId: out.supplier,
  date: hoy,
  dueDate: dia(30),
  supplierInvoiceNumber: `QA-${Date.now() % 1e6}`,
  lines: [
    {
      product: 'QA- Asesoría contable',
      quantity: 1,
      unitPrice: 30000,
      total: 30000,
      expenseAccountId: id('5600'),
      nature: 'SERVICES',
    },
  ],
});
paso(
  'Factura de proveedor (honorarios 30,000)',
  b,
  b.ok ? '' : JSON.stringify(b.json?.errors ?? b.json).slice(0, 400),
);
out.bill = b.json?.id;
const s = paso(
  '  contabilizada',
  await p.post(`/accounts-payable/${out.bill}/submit-for-approval`),
);
console.log('   estado', s?.status);
const g = await p.post('/accounts-payable/payments', {
  paymentDate: hoy,
  bankAccountId: caja.id,
  reference: 'QA-TRF-1',
  lines: [{ vendorBillId: out.bill, amount: 12000 }],
});
paso(
  'Pago parcial (12,000)',
  g,
  g.ok ? '' : JSON.stringify(g.json?.errors ?? g.json).slice(0, 400),
);
const src = lista(
  (await p.get('/fixed-assets/capitalization-sources')).json,
)[0];
const act = await p.post('/fixed-assets', {
  name: 'QA- Camión de reparto',
  acquisitionDate: '2026-07-01',
  inServiceDate: '2026-07-01',
  cost: 240000,
  residualValue: 0,
  usefulLifeMonths: 60,
  depreciationMethod: 'STRAIGHT_LINE',
  assetAccountId: id('1210'),
  accumulatedDepreciationAccountId: id('1220'),
  depreciationExpenseAccountId: id('5500'),
  capitalization: { method: 'VENDOR_BILL', vendorBillId: src?.id },
});
paso(
  'Activo fijo ligado a la factura',
  act,
  act.ok ? '' : JSON.stringify(act.json?.errors ?? act.json).slice(0, 400),
);
out.asset = act.json?.id;
for (const m of ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11']) {
  const r = await p.post('/fixed-assets/depreciation-runs', { period: m });
  paso(
    `Depreciación ${m}`,
    r,
    r.ok
      ? `${r.json?.total ?? ''}`
      : JSON.stringify(r.json?.errors ?? r.json).slice(0, 300),
  );
}
datos('base', out);
