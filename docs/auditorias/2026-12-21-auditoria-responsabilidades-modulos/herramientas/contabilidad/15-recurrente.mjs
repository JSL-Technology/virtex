/** C — recurrente: el Auxiliar programa 300,000 al mes; se entrega al mismo trabajo que encola el planificador de la 1:00. ¿Pasa por la aprobación? ¿Se puede revertir? */
import { createRequire } from 'node:module';
import path from 'node:path';
import { empresas, persona, lista, datos } from './api.mjs';
const require = createRequire(path.join(process.cwd(), 'package.json'));
const { Queue } = require('bullmq');
const E = 'Conta33';
const p = await persona(E, 'auxiliar');
const o = await persona(E, 'owner');
const A = datos(`cuentas-${E}`);
const id = (c) => A[c].id;
const J = Object.fromEntries(
  lista((await p.get('/journals')).json).map((j) => [j.code, j.id]),
);
const org = empresas[E].organizationId;
const r = await p.post('/recurring-journal-entries', {
  description: 'QA- Iguala mensual de asesoría',
  journalId: J.GENERAL,
  frequency: 'MONTHLY',
  startDate: '2026-12-01',
  lines: [
    { accountId: id('5600'), debit: 300000, credit: 0 },
    { accountId: id('2120'), debit: 0, credit: 300000 },
  ],
});
console.log(
  'recurrente de 300,000 → HTTP',
  r.status,
  r.key ?? '',
  'pendientes',
  r.json?.pendingOccurrences,
  'próxima',
  r.json?.nextDate ?? r.json?.nextRunDate,
);
const q = new Queue('recurring-entries-processor', {
  connection: { host: '127.0.0.1', port: 6379 },
});
await q.add(
  'process-recurring-entry',
  {
    recurringEntryId: r.json.id,
    dateToPost: '2026-12-01',
    organizationId: org,
  },
  { jobId: `recurring-${r.json.id}-2026-12-01` },
);
let e = [];
for (let i = 0; i < 40 && !e.length; i++) {
  await new Promise((ok) => setTimeout(ok, 500));
  e = lista(
    (await p.get(`/recurring-journal-entries/${r.json.id}/entries`)).json,
  );
}
console.log('asientos generados:', JSON.stringify(e));
await q.close();
const entry = e[0]?.id ?? e[0]?.entryId;
if (entry) {
  const v = (await o.get(`/journal-entries/${entry}`)).json;
  console.log(
    'asiento',
    v.entryNumber,
    v.status,
    'origen',
    JSON.stringify(v.origin ?? null),
    'systemReason',
    v.systemReason,
    'creado por',
    v.createdBy ?? v.createdByUserId ?? null,
  );
  const rv = await o.post(`/journal-entries/${entry}/reverse`, {
    reason: 'QA- error',
    reversalDate: '2026-12-21',
  });
  console.log('revertir (propietario) → HTTP', rv.status, rv.key ?? '');
  const ed = await o.patch(`/journal-entries/${entry}`, {
    date: '2026-12-01',
    description: 'QA- Iguala corregida',
    journalId: J.GENERAL,
    lines: [
      { accountId: id('5600'), debit: 1, credit: 0 },
      { accountId: id('2120'), debit: 0, credit: 1 },
    ],
    modificationReason: 'QA- corrección',
  });
  console.log(
    'corregir (propietario) → HTTP',
    ed.status,
    ed.json?.status ?? '',
    ed.key ?? '',
  );
}
datos('recurrente', { id: r.json?.id, entry });
process.exit(0);
