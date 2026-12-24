/** Contabilidad 2 — documentos reales que contabilizan solos: factura B02 y cobro, factura de proveedor y pago, préstamo, equipo y depreciación. */
import { persona, lista, paso, datos } from './api.mjs';
const E = 'Conta33';
const p = await persona(E, 'owner');
const A = datos(`cuentas-${E}`);
const out = datos('base');
const id = (code) =>
  A[code]?.id ?? (code === '2125' ? out.loanAccount : undefined);
const J = Object.fromEntries(
  lista((await p.get('/journals')).json).map((j) => [j.code, j.id]),
);
const dia = (d) =>
  new Date(Date.now() - 4 * 3600e3 + d * 864e5).toISOString().slice(0, 10);
const hoy = dia(0);
const asiento = (date, description, lines, extra = {}) =>
  p.post('/journal-entries', {
    date,
    description,
    journalId: J.GENERAL,
    lines: lines.map(([code, debit, credit, more]) => ({
      accountId: id(code),
      debit,
      credit,
      ...more,
    })),
    ...extra,
  });

paso(
  'Préstamo a un año recibido (500,000)',
  await asiento('2026-12-01', 'QA- Préstamo bancario a 12 meses', [
    ['1120', 500000, 0],
    ['2125', 0, 500000],
  ]),
);
paso(
  'Intereses pagados (6,250)',
  await asiento('2026-12-15', 'QA- Intereses del préstamo', [
    ['5700', 6250, 0],
    ['1120', 0, 6250],
  ]),
);

const bancos = lista((await p.get('/treasury/bank-accounts')).json);
console.log(
  'cuentas de tesorería:',
  bancos
    .map(
      (b) =>
        `${b.name}|${b.type ?? ''}|${b.glAccount?.code ?? b.glAccountId?.slice?.(0, 8) ?? ''}`,
    )
    .join(' · '),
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
const caja = banco ?? bancos[0];
out.bankAccount = caja?.id;

// Venta a crédito con comprobante B02 y su cobro parcial.
paso(
  'Rango B02',
  await p.post('/einvoicing/regime/ranges', {
    documentType: 'B02',
    startsAt: 1,
    endsAt: 200,
    validUntil: '2027-12-31',
  }),
);
const cliente = paso(
  'Cliente',
  await p.post('/customers', {
    companyName: 'QA- Colmado La Esquina',
    country: 'DO',
  }),
);
out.customer = cliente?.id;
const f = paso(
  'Factura B02 a crédito',
  await p.post('/invoices', {
    customerId: cliente?.id,
    issueDate: hoy,
    dueDate: dia(30),
    fiscalDocumentType: 'B02',
    lineItems: [
      {
        description: 'QA- Servicio de mantenimiento',
        quantity: 1,
        unitPrice: 20000,
        taxRate: 0.18,
        taxTreatment: 'TAXED',
        isService: true,
      },
    ],
  }),
);
if (f?.status === 'DRAFT')
  paso(
    '  emitida',
    await p.post(`/invoices/${f.id}/issue`, { fiscalDocumentType: 'B02' }),
  );
out.invoice = f?.id;
paso(
  'Cobro parcial (10,000)',
  await p.post('/customer-payments', {
    customerId: cliente?.id,
    paymentDate: hoy,
    bankAccountId: caja?.id,
    amountReceived: 10000,
    lines: [{ invoiceId: f?.id, amount: 10000 }],
  }),
);

// Factura de proveedor por servicios y pago parcial.
const prov = paso(
  'Proveedor',
  await p.post('/suppliers', {
    name: 'QA- Servicios Generales',
    country: 'DO',
  }),
);
out.supplier = prov?.id;
const b = paso(
  'Factura de proveedor (honorarios 30,000)',
  await p.post('/accounts-payable', {
    vendorId: prov?.id,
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
        nature: 'SERVICE',
      },
    ],
  }),
);
out.bill = b?.id;
const s = paso(
  '  contabilizada',
  await p.post(`/accounts-payable/${b?.id}/submit-for-approval`),
);
console.log('   estado', s?.status);
paso(
  'Pago parcial (12,000)',
  await p.post('/accounts-payable/payments', {
    paymentDate: hoy,
    bankAccountId: caja?.id,
    reference: 'QA-TRF-1',
    lines: [{ vendorBillId: b?.id, amount: 12000 }],
  }),
);

// Equipo comprado con factura de proveedor, registrado como activo fijo y depreciado.
const e = paso(
  'Compra de equipo (240,000)',
  await p.post('/accounts-payable', {
    vendorId: prov?.id,
    date: '2026-07-01',
    dueDate: '2026-07-31',
    supplierInvoiceNumber: `QA-EQ-${Date.now() % 1e6}`,
    lines: [
      {
        product: 'QA- Camión de reparto',
        quantity: 1,
        unitPrice: 240000,
        total: 240000,
        expenseAccountId: id('1210'),
      },
    ],
  }),
);
out.assetBill = e?.id;
const es = paso(
  '  contabilizada',
  await p.post(`/accounts-payable/${e?.id}/submit-for-approval`),
);
console.log('   estado', es?.status);
const fuentes = await p.get('/fixed-assets/capitalization-sources');
console.log(
  'fuentes de capitalización',
  fuentes.status,
  JSON.stringify(lista(fuentes.json).slice(0, 2)).slice(0, 500),
);
datos('base', out);
