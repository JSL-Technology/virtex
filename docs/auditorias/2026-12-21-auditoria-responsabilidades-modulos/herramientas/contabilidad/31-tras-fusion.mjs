/** C — tras fusionar Clientes: ¿se puede facturar? Y ¿qué deja una fecha mal escrita? */
import { persona, lista, datos } from './api.mjs';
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
const rnc = (prefix) => {
  const w = [7, 9, 8, 6, 5, 4, 3, 2];
  const b = prefix.padStart(8, '0').slice(0, 8);
  const s = [...b].reduce((a, d, i) => a + Number(d) * w[i], 0);
  const r = s % 11;
  return `${b}${r === 0 ? 2 : r === 1 ? 1 : 11 - r}`;
};
if (process.argv[2] !== 'fecha') {
  say(
    'RNC sintético',
    await o.patch('/organizations/profile', {
      taxId: rnc(String(13400000 + (Date.now() % 500000))),
    }),
  );
  const cli = lista((await o.get('/customers')).json)[0];
  const f = await o.post('/invoices', {
    customerId: cli.id,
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
  say('Emitir una factura después de la fusión', f);
  if (!f.ok) console.log('  ', JSON.stringify(f.json).slice(0, 500));
  const s = await o.get('/invoices/context');
  console.log(
    '¿lista para facturar?',
    s.json?.ready,
    JSON.stringify(s.json?.missing),
  );
} else {
  const anios = async () =>
    JSON.stringify(
      lista((await o.get('/accounting/fiscal-years')).json).map(
        (y) => `${y.startDate?.slice(0, 4)} ${y.status}`,
      ),
    );
  console.log('años fiscales antes:', await anios());
  say(
    'Asiento con el año mal escrito (2016-12-15)',
    await o.post('/journal-entries', {
      date: '2016-12-15',
      description: 'QA- Fecha mal escrita',
      journalId: J.GENERAL,
      lines: [
        { accountId: id('5600'), debit: 10, credit: 0 },
        { accountId: id('1120'), debit: 0, credit: 10 },
      ],
    }),
  );
  console.log('años fiscales después:', await anios());
  const per = lista((await o.get('/accounting/periods')).json);
  console.log(
    'períodos que devuelve la API:',
    per.length,
    per
      .map((x) => x.startDate?.slice(0, 7))
      .sort()
      .slice(0, 3)
      .join(' '),
    '…',
  );
  const ene = per.find((x) => x.startDate?.startsWith('2026-01'));
  say(
    'Cerrar enero de 2026',
    await o.post('/accounting/close-period', { periodId: ene?.id }),
  );
}
