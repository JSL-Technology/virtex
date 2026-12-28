/** C — empresa de pruebas CONTA33P: fusionar la cuenta de Clientes, cambiar el libro por defecto, año anterior sin cerrar. */
import { persona, lista, datos, paso } from './api.mjs';
const E = 'Conta33P';
const o = await persona(E, 'owner');
const A = datos(`cuentas-${E}`);
const id = (c) => A[c]?.id;
const J = Object.fromEntries(
  lista((await o.get('/journals')).json).map((j) => [j.code, j.id]),
);
const dia = (d) =>
  new Date(Date.now() - 4 * 3600e3 + d * 864e5).toISOString().slice(0, 10);
const hoy = dia(0);
const say = (l, r) =>
  console.log(
    `${l} → HTTP ${r.status} ${r.json?.status ?? ''} ${r.json?.entryNumber ?? r.json?.invoiceNumber ?? ''} ${r.key ?? ''} ${r.ok ? '' : JSON.stringify(r.json?.fieldErrors ?? r.json?.params ?? '').slice(0, 260)}`,
  );
const asiento = (date, d, lines) =>
  o.post('/journal-entries', {
    date,
    description: d,
    journalId: J.GENERAL,
    lines: lines.map(([c, x, y]) => ({
      accountId: id(c),
      debit: x,
      credit: y,
    })),
  });
const paso1 = process.argv[3] ?? process.argv[2];
if (paso1 === 'anterior') {
  say(
    'Asiento de ventas con fecha 2025-06-15',
    await asiento('2025-06-15', 'QA- Ventas de 2025', [
      ['1120', 100000, 0],
      ['4100', 0, 100000],
    ]),
  );
  say(
    'Asiento de ventas con fecha 2026-06-15',
    await asiento('2026-06-15', 'QA- Ventas de 2026', [
      ['1120', 40000, 0],
      ['4100', 0, 40000],
    ]),
  );
  const fy = lista((await o.get('/accounting/fiscal-years')).json);
  console.log(
    'años fiscales:',
    JSON.stringify(fy.map((y) => [y.startDate, y.endDate, y.status])),
  );
  const bg = (
    await o.get('/financial-reporting/balance-sheet?asOfDate=2026-12-31')
  ).json;
  const er = (
    await o.get(
      '/financial-reporting/income-statement?startDate=2026-01-01&endDate=2026-12-31',
    )
  ).json;
  console.log(
    'BALANCE «Resultado del ejercicio»:',
    bg.equity?.unclosedResult,
    '· ESTADO DE RESULTADOS 2026:',
    er.netIncome,
    '· cuadra',
    bg.isBalanced,
  );
}
if (paso1 === 'fusion') {
  const pv = await o.get(
    `/chart-of-accounts/merge/preview?sourceAccountId=${id('1130')}&destinationAccountId=${id('1160')}`,
  );
  console.log(
    'vista previa → HTTP',
    pv.status,
    'impedimentos',
    JSON.stringify(pv.json?.blockers),
    'avisos',
    JSON.stringify(pv.json?.warnings),
  );
  const m = await o.post('/chart-of-accounts/merge', {
    sourceAccountId: id('1130'),
    destinationAccountId: id('1160'),
    reason: 'QA- prueba de fusión de una cuenta de control',
  });
  say('Fusionar 1130 en 1160', m);
  console.log('  ', JSON.stringify(m.json));
  await new Promise((ok) => setTimeout(ok, 4000));
  const c = (await o.get(`/chart-of-accounts/${id('1130')}`)).json;
  console.log(
    '1130 ahora: activa',
    c.isActive,
    'bloqueada',
    c.isBlockedForPosting,
    'rol',
    c.systemRole,
  );
  say(
    'Rango B02',
    await o.post('/einvoicing/regime/ranges', {
      documentType: 'B02',
      startsAt: 1,
      endsAt: 100,
      validUntil: '2027-12-31',
    }),
  );
  const cli = await o.post('/customers', {
    companyName: 'QA- Cliente después de la fusión',
    country: 'DO',
  });
  say('Cliente', cli);
  const f = await o.post('/invoices', {
    customerId: cli.json?.id,
    issueDate: hoy,
    dueDate: dia(30),
    fiscalDocumentType: 'B02',
    lineItems: [
      {
        description: 'QA- Servicio',
        quantity: 1,
        unitPrice: 1000,
        taxRate: 0.18,
        taxTreatment: 'TAXED',
        isService: true,
      },
    ],
  });
  say('Emitir una factura después', f);
  console.log('  ', f.ok ? '' : JSON.stringify(f.json).slice(0, 500));
  const s = await o.get('/invoices/context');
  console.log(
    '¿lista para facturar?',
    s.json?.ready,
    JSON.stringify(s.json?.missing ?? s.json?.blockers),
  );
}
if (paso1 === 'libro') {
  const antes = (
    await o.get(
      '/financial-reporting/trial-balance?startDate=2026-01-01&endDate=2026-12-31',
    )
  ).json;
  console.log(
    'ANTES balanza:',
    antes.ledger?.name,
    'filas',
    antes.rows?.length,
    'debe',
    antes.totals?.periodDebit,
  );
  const l = await o.post('/accounting/ledgers', {
    name: 'QA- Libro fiscal',
    currency: 'DOP',
  });
  say('Crear un segundo libro', l);
  say(
    'Hacerlo el libro por defecto',
    await o.patch(`/accounting/ledgers/${l.json?.id}`, { isDefault: true }),
  );
  const d = (
    await o.get(
      '/financial-reporting/trial-balance?startDate=2026-01-01&endDate=2026-12-31',
    )
  ).json;
  console.log(
    'DESPUÉS balanza:',
    d.ledger?.name,
    'filas',
    d.rows?.length,
    'debe',
    d.totals?.periodDebit,
    'cuadra',
    d.isBalanced,
  );
  const bg = (
    await o.get('/financial-reporting/balance-sheet?asOfDate=2026-12-31')
  ).json;
  console.log(
    'DESPUÉS balance: libro',
    bg.ledger?.name,
    'activos',
    bg.assets?.total,
  );
  datos('libros', { segundo: l.json?.id });
}
