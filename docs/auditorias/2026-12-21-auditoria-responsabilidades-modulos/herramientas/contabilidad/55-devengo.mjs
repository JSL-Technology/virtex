/** C-34 — un ajuste de fin de período marcado «se revierte el mes siguiente» ¿se puede revertir? Conta33P, 10.00 de caja a bancos (no cambia totales). */
import { persona, lista, datos } from './api.mjs';
const E = 'Conta33P';
const o = await persona(E, 'owner');
const A = datos(`cuentas-${E}`);
const J = Object.fromEntries(
  lista((await o.get('/journals')).json).map((j) => [j.code, j.id]),
);
const libro = lista((await o.get('/accounting/ledgers')).json).find(
  (l) => l.isDefault,
);
const a = await o.post('/journal-entries/adjustments/period-end', {
  ledgerId: libro.id,
  date: '2026-11-30',
  description: 'QA- Gasto devengado de noviembre',
  adjustmentType: 'ACCRUAL',
  journalId: J.GENERAL,
  reversesNextPeriod: true,
  lines: [
    { accountId: A['1110'].id, debit: 10, credit: 0 },
    { accountId: A['1120'].id, debit: 0, credit: 10 },
  ],
});
const e = a.json?.adjustment ?? a.json;
console.log(
  '1. ajuste devengado → HTTP',
  a.status,
  e?.status ?? a.key,
  e?.entryNumber,
  '| se revierte el mes siguiente:',
  e?.reversesNextPeriod,
  '| systemReason:',
  e?.systemReason,
);
const r = await o.post(`/journal-entries/${e.id}/create-reversal`, {});
console.log(
  '2. la misma función que usa la tarea automática → HTTP',
  r.status,
  r.key ?? r.json?.status,
  '|',
  r.json?.message ?? '',
);
const m = await o.post(`/journal-entries/${e.id}/reverse`, {
  reversalDate: '2026-12-01',
  reason: 'QA- reversión del devengo',
});
console.log('3. revertirlo a mano → HTTP', m.status, m.key ?? m.json?.status);
const p = await o.patch(`/journal-entries/${e.id}`, {
  date: '2026-11-30',
  description: 'QA- corregido',
  journalId: J.GENERAL,
  modificationReason: 'QA- corregir',
  lines: [
    { accountId: A['1110'].id, debit: 1, credit: 0 },
    { accountId: A['1120'].id, debit: 0, credit: 1 },
  ],
});
console.log('4. corregirlo → HTTP', p.status, p.key ?? p.json?.status);
const per =
  lista(Object.values((await o.get('/accounting/periods')).json))
    .flat()
    .find((x) => /iciembre 2026/.test(x.name)) ??
  lista((await o.get('/accounting/periods')).json).find((x) =>
    String(x.startDate).startsWith('2026-12'),
  );
console.log('   período', per?.name, per?.id);
const c = await o.get(`/accounting/periods/${per.id}/closing-checklist`);
const item = lista(Array.isArray(c.json) ? c.json : Object.values(c.json)).find(
  (i) => i.id === 'pending-accrual-reversals',
);
console.log('5. lista de cierre de diciembre:', JSON.stringify(item));
datos('devengo', { id: e.id, numero: e.entryNumber, periodo: per.id });
