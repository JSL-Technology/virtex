/** C — caminos que saltan la aprobación, segunda parte: el Auxiliar (ver, crear y editar asientos) prueba corregir, reclasificar, ajuste de fin de período, importar y recurrente. */
import { persona, lista, datos } from './api.mjs';
const E = 'Conta33';
const p = await persona(E, 'auxiliar');
const o = await persona(E, 'owner');
const A = datos(`cuentas-${E}`);
const id = (c) => A[c].id;
const J = Object.fromEntries(
  lista((await p.get('/journals')).json).map((j) => [j.code, j.id]),
);
const ledger = lista((await p.get('/accounting/ledgers')).json)[0].id;
const linea = (a, d, c) => ({ accountId: id(a), debit: d, credit: c });
const cuerpo = (desc, monto) => ({
  date: '2026-12-11',
  description: desc,
  journalId: J.GENERAL,
  lines: [linea('5600', monto, 0), linea('1120', 0, monto)],
});
const say = (label, r) =>
  console.log(
    `${label} → HTTP ${r.status} · ${r.json?.status ?? ''} ${r.json?.entryNumber ?? ''} ${r.key ?? ''}${r.ok ? '' : ' ' + JSON.stringify(r.json?.fieldErrors ?? '').slice(0, 260)}`,
  );
const res = {};
const a = await p.post(
  '/journal-entries',
  cuerpo('QA- Honorarios 300,000 (directo)', 300000),
);
say('1. Crear 300,000', a);
res.directo = a.json?.id;
const b = await p.post(
  '/journal-entries',
  cuerpo('QA- Honorarios (pequeño)', 100),
);
say('2a. Crear 100', b);
const b2 = await p.patch(`/journal-entries/${b.json?.id}`, {
  ...cuerpo('QA- Honorarios 300,000 (corregido)', 300000),
  modificationReason: 'QA- corrijo el monto',
});
say('2b. Corregirlo a 300,000', b2);
res.corregido = b2.json?.id;
res.original = b.json?.id;
say(
  '3. Reclasificar 300,000',
  await p.post('/journal-entries/adjustments/reclassify', {
    ledgerId: ledger,
    date: '2026-12-11',
    fromAccountId: id('5600'),
    toAccountId: id('5900'),
    amount: 300000,
    description: 'QA- Reclasificación',
    journalId: J.GENERAL,
  }),
);
const fin = await p.post('/journal-entries/adjustments/period-end', {
  ledgerId: ledger,
  date: '2026-12-11',
  description: 'QA- Acumulación de honorarios',
  journalId: J.GENERAL,
  adjustmentType: 'ACCRUAL',
  reversesNextPeriod: true,
  lines: [linea('5600', 300000, 0), linea('2120', 0, 300000)],
});
say('4. Ajuste de fin de período 300,000', fin);
res.fin = fin.json?.id;
// 5. Importar un archivo con un asiento de 300,000.
const csv = [
  'fecha;descripcion;cuenta;debito;credito;referencia',
  '2026-12-11;QA- Honorarios importados;5600;300000;0;QA-IMP-1',
  '2026-12-11;QA- Honorarios importados;1120;0;300000;QA-IMP-1',
].join('\n');
const form = () => {
  const f = new FormData();
  f.append('file', new Blob([csv], { type: 'text/csv' }), 'qa-asientos.csv');
  return f;
};
const h = await p.post('/journal-entries/import/headers', form());
console.log(
  '5a. Cabeceras → HTTP',
  h.status,
  JSON.stringify(h.json).slice(0, 200),
);
res.csv = csv;
datos('aprobacion-b', res);
const pend = await o.get('/workflows/approvals/pending');
console.log(
  'En la bandeja:',
  JSON.stringify(
    lista(pend.json).map((x) => ({ tipo: x.documentType, monto: x.amount })),
  ).slice(0, 300),
);
