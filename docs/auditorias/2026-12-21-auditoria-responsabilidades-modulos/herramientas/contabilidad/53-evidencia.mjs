/** C — ajuste de auditoría pendiente: la evidencia se adjunta, ¿se puede volver a abrir? (Conta33P) */
import { persona, lista, datos } from './api.mjs';
const E = 'Conta33P';
const o = await persona(E, 'owner');
const A = datos(`cuentas-${E}`);
const id = (x) => A[x]?.id;
const J = Object.fromEntries(
  lista((await o.get('/journals')).json).map((j) => [j.code, j.id]),
);
const say = (l, r) =>
  console.log(
    `${l} → HTTP ${r.status} ${r.json?.status ?? ''} ${r.key ?? ''} ${r.ok ? '' : JSON.stringify(r.json?.fieldErrors ?? r.json?.params ?? '').slice(0, 260)}`,
  );
const roles = lista((await o.get('/roles')).json);
const admin = roles.find(
  (r) => r.name === 'ADMINISTRATOR' || /admin/i.test(r.name),
);
const pol = await o.post('/workflows/policies', {
  name: 'QA- Ajustes de auditoría',
  documentType: 'AUDIT_ADJUSTMENT',
  steps: [{ order: 1, minAmount: 0, roleId: admin.id }],
});
say('Política de aprobación', pol);
const fy = lista((await o.get('/accounting/fiscal-years')).json).find((y) =>
  y.startDate.startsWith('2025'),
);
const aj = await o.post('/audit/adjustments', {
  fiscalYearId: fy.id,
  date: '2025-12-31',
  description: 'QA- Provisión no registrada en 2025',
  journalId: J.GENERAL,
  lines: [
    {
      accountId: id('5600'),
      debit: 2500,
      credit: 0,
      description: 'QA- Provisión',
    },
    {
      accountId: id('2120'),
      debit: 0,
      credit: 2500,
      description: 'QA- Provisión',
    },
  ],
});
say('Ajuste propuesto', aj);
const a = aj.json?.id ?? aj.json?.adjustment?.id;
const f = new FormData();
f.append(
  'file',
  new Blob(
    [
      '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
    ],
    { type: 'application/pdf' },
  ),
  'QA-carta-del-auditor.pdf',
);
say(
  'Adjuntar la carta del auditor',
  await o.post(`/audit/adjustments/${a}/evidence`, f),
);
const d = (await o.get(`/audit/adjustments/${a}`)).json;
const ev = (d.evidence ?? d.attachments ?? [])[0];
console.log('evidencia guardada:', JSON.stringify(ev).slice(0, 300));
for (const u of [
  `/audit/adjustments/${a}/evidence`,
  `/audit/adjustments/${a}/evidence/${ev?.id}`,
  `/audit/adjustments/${a}/evidence/${ev?.id}/download`,
])
  say(`GET ${u.replace(a, ':id').replace(ev?.id, ':ev')}`, await o.get(u));
datos('ajuste-pendiente', { id: a });
