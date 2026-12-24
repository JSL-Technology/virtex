/**
 * C-14 (origen) — «Revertir» rechaza cualquier asiento con un motivo de sistema, aunque lo haya escrito una persona:
 * el que pasó por aprobación. Y de paso: ¿revertir un asiento grande pasa por la política? Conta33P; el dinero va de Caja a Bancos y vuelve.
 */
import { persona, lista, datos } from './api.mjs';
const E = 'Conta33P';
const p = await persona(E, 'accountant');
const o = await persona(E, 'owner');
const A = datos(`cuentas-${E}`);
const id = (c) => A[c].id;
const J = Object.fromEntries(
  lista((await o.get('/journals')).json).map((j) => [j.code, j.id]),
);
const roles = lista((await o.get('/roles')).json);
const admin = roles.find((r) => /admin/i.test(r.name));
const existentes = lista((await o.get('/workflows/policies')).json);
let pol = existentes.find((x) => x.documentType === 'JOURNAL_ENTRY');
if (!pol) {
  const r = await o.post('/workflows/policies', {
    name: 'QA- Asientos desde 100,000',
    documentType: 'JOURNAL_ENTRY',
    steps: [{ order: 1, minAmount: 100000, roleId: admin.id }],
  });
  console.log('política → HTTP', r.status, r.key ?? '');
  pol = r.json;
}
const cuerpo = (desc, monto) => ({
  date: '2026-12-15',
  description: desc,
  journalId: J.GENERAL,
  lines: [
    { accountId: id('1120'), debit: monto, credit: 0 },
    { accountId: id('1110'), debit: 0, credit: monto },
  ],
});
const s = {};
const a = await p.post(
  '/journal-entries',
  cuerpo('QA- Depósito de caja a bancos (con aprobación)', 150000),
);
console.log(
  '1. el contador registra 150,000 → HTTP',
  a.status,
  a.json?.status ?? a.key,
);
const pend = lista((await o.get('/workflows/approvals/pending')).json);
const req = pend.find((x) => (x.documentId ?? '') === a.json.id) ?? pend.at(-1);
console.log('   pendientes:', pend.length);
const ap = await o.post(`/workflows/approve/${req.id}`, {
  comment: 'QA- conforme',
});
console.log('2. el administrador aprueba → HTTP', ap.status, ap.key ?? '');
const e = (await o.get(`/journal-entries/${a.json.id}`)).json;
console.log(
  '   queda:',
  e.status,
  e.entryNumber,
  '| origen:',
  JSON.stringify(e.origin ?? e.entryOrigin ?? null),
);
s.aprobado = { id: a.json.id, numero: e.entryNumber };
const r1 = await o.post(`/journal-entries/${a.json.id}/reverse`, {
  reversalDate: '2026-12-15',
  reason: 'QA- el depósito no se hizo',
});
console.log(
  '3. revertirlo → HTTP',
  r1.status,
  r1.key ?? r1.json?.status,
  '|',
  r1.json?.message ?? '',
);
const m = await o.patch(`/journal-entries/${a.json.id}`, {
  ...cuerpo('QA- Depósito de caja a bancos (con aprobación)', 1),
  modificationReason: 'QA- dejarlo en 1 porque no se puede revertir',
});
console.log(
  '4. corregirlo a 1 → HTTP',
  m.status,
  m.json?.status ?? m.key,
  m.json?.entryNumber ?? '',
);
s.rodeo = { id: m.json?.id, numero: m.json?.entryNumber };
const b = await p.post('/journal-entries', cuerpo('QA- Depósito pequeño', 100));
const g = await o.patch(`/journal-entries/${b.json.id}`, {
  ...cuerpo('QA- Depósito grande por corrección', 150000),
  modificationReason: 'QA- monto',
});
console.log(
  '5. uno de 100 corregido a 150,000 → HTTP',
  g.status,
  g.json?.status ?? g.key,
  g.json?.entryNumber ?? '',
);
const r2 = await o.post(`/journal-entries/${g.json.id}/reverse`, {
  reversalDate: '2026-12-15',
  reason: 'QA- anular el grande',
});
console.log(
  '6. revertir 150,000 (sin motivo de sistema) → HTTP',
  r2.status,
  r2.json?.status ?? r2.key,
  r2.json?.entryNumber ?? '',
);
console.log(
  '   en la bandeja quedan',
  lista((await o.get('/workflows/approvals/pending')).json).length,
);
if (m.ok) {
  const r3 = await o.post(`/journal-entries/${m.json.id}/reverse`, {
    reversalDate: '2026-12-15',
    reason: 'QA- dejar en cero',
  });
  console.log(
    '7. revertir el corregido (1) → HTTP',
    r3.status,
    r3.json?.status ?? r3.key,
  );
}
datos('aprobado', s);
