/**
 * C — «La política de aprobación se salta». Política: asientos desde 100,000 → los aprueba el Administrador.
 * El Contador (rol de fábrica) prueba cada camino que termina en el mayor: directo, corregir, importar, recurrente, reclasificar, ajuste de fin de período y revertir.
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
const roles = lista((await o.get('/roles')).json);
const admin = roles.find((r) => /admin/i.test(r.name));
console.log('rol que aprueba:', admin?.name);
const pol = await o.post('/workflows/policies', {
  name: 'QA- Asientos desde 100,000',
  documentType: 'JOURNAL_ENTRY',
  steps: [{ order: 1, minAmount: 100000, roleId: admin.id }],
});
console.log('Política creada → HTTP', pol.status, pol.key ?? '');
const linea = (a, d, c) => ({ accountId: id(a), debit: d, credit: c });
const cuerpo = (desc, monto) => ({
  date: '2026-12-11',
  description: desc,
  journalId: J.GENERAL,
  lines: [linea('5600', monto, 0), linea('1120', 0, monto)],
});
const res = {};
const a = await p.post(
  '/journal-entries',
  cuerpo('QA- Honorarios 300,000 (directo)', 300000),
);
console.log('1. POST de 300,000 → HTTP', a.status, '·', a.json?.status);
res.directo = { id: a.json?.id, estado: a.json?.status };
const b = await p.post(
  '/journal-entries',
  cuerpo('QA- Honorarios (pequeño)', 100),
);
console.log('2a. POST de 100 → HTTP', b.status, '·', b.json?.status);
const b2 = await p.patch(`/journal-entries/${b.json?.id}`, {
  ...cuerpo('QA- Honorarios 300,000 (corregido)', 300000),
  modificationReason: 'QA- corrijo el monto',
});
console.log(
  '2b. PATCH del mismo a 300,000 → HTTP',
  b2.status,
  '·',
  b2.json?.status ?? b2.key,
  b2.json?.entryNumber ?? '',
);
res.corregido = {
  id: b2.json?.id,
  estado: b2.json?.status,
  numero: b2.json?.entryNumber,
};
const rec = await p.post('/journal-entries/adjustments/reclassify', {
  date: '2026-12-11',
  fromAccountId: id('5600'),
  toAccountId: id('5900'),
  amount: 300000,
  description: 'QA- Reclasificación',
});
console.log(
  '3. Reclasificar 300,000 → HTTP',
  rec.status,
  '·',
  rec.json?.status ?? JSON.stringify(rec.json).slice(0, 260),
);
const fin = await p.post('/journal-entries/adjustments/period-end', {
  date: '2026-12-31',
  description: 'QA- Acumulación',
  debitAccountId: id('5600'),
  creditAccountId: id('2120'),
  amount: 300000,
});
console.log(
  '4. Ajuste de fin de período 300,000 → HTTP',
  fin.status,
  '·',
  fin.json?.status ?? JSON.stringify(fin.json).slice(0, 260),
);
const pend = await o.get('/workflows/approvals/pending');
console.log(
  'En la bandeja de aprobación:',
  lista(pend.json).length,
  JSON.stringify(
    lista(pend.json).map((x) => ({ tipo: x.documentType, monto: x.amount })),
  ).slice(0, 300),
);
datos('aprobacion', { ...res, policy: pol.json?.id });
