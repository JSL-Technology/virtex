/** Contabilidad 4 — ajuste de auditoría con descripción por línea y evidencia adjunta; y quién lo publica cuando no hay política. */
import { persona, lista, paso, datos } from './api.mjs';
const E = 'Conta33';
const o = await persona(E, 'owner');
const A = datos(`cuentas-${E}`);
const id = (c) => A[c]?.id;
const out = datos('base');
const J = Object.fromEntries(
  lista((await o.get('/journals')).json).map((j) => [j.code, j.id]),
);
const fy = lista((await o.get('/accounting/fiscal-years')).json)[0];
const aj = await o.post('/audit/adjustments', {
  fiscalYearId: fy.id,
  date: '2026-11-30',
  description: 'QA- Ajuste de auditoría: gasto no registrado',
  journalId: J.GENERAL,
  lines: [
    {
      accountId: id('5600'),
      debit: 1500,
      credit: 0,
      description: 'QA- Papelería de noviembre',
    },
    {
      accountId: id('2120'),
      debit: 0,
      credit: 1500,
      description: 'QA- Papelería por pagar',
    },
  ],
});
paso(
  'Ajuste de auditoría',
  aj,
  aj.ok
    ? JSON.stringify(aj.json).slice(0, 500)
    : JSON.stringify(aj.json).slice(0, 500),
);
out.auditAdjustment = aj.json?.id ?? aj.json?.adjustment?.id;
if (out.auditAdjustment) {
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
  const ev = await o.post(
    `/audit/adjustments/${out.auditAdjustment}/evidence`,
    f,
  );
  paso('  evidencia', ev, JSON.stringify(ev.json).slice(0, 300));
  const d = await o.get(`/audit/adjustments/${out.auditAdjustment}`);
  console.log('detalle:', JSON.stringify(d.json).slice(0, 900));
}
datos('base', out);
