/** C — ajuste de auditoría sobre 2025, ya cerrado: evidencia que se adjunta y ¿se puede abrir? ¿quién lo publica sin política? */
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
const fy = lista((await o.get('/accounting/fiscal-years')).json).find((y) =>
  y.startDate.startsWith('2025'),
);
console.log('año', fy.startDate, fy.status);
for (const c of ['5600', '2120'])
  say(
    `Vigencia de ${c} desde 2025`,
    await o.patch(`/chart-of-accounts/${id(c)}`, {
      effectiveFrom: '2025-01-01',
      reasonForChange: 'QA- cargar 2025',
    }),
  );
const cuerpo = {
  fiscalYearId: fy.id,
  date: '2025-12-31',
  description: 'QA- Gasto de 2025 no registrado',
  journalId: J.GENERAL,
  lines: [
    {
      accountId: id('5600'),
      debit: 1500,
      credit: 0,
      description: 'QA- Papelería',
    },
    {
      accountId: id('2120'),
      debit: 0,
      credit: 1500,
      description: 'QA- Papelería por pagar',
    },
  ],
};
const aj = await o.post('/audit/adjustments', cuerpo);
say('Ajuste propuesto', aj);
const a = aj.json?.id ?? aj.json?.adjustment?.id;
console.log('  ', JSON.stringify(aj.json).slice(0, 700));
if (a) {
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
  const ev = await o.post(`/audit/adjustments/${a}/evidence`, f);
  say('Adjuntar la carta del auditor', ev);
  const d = await o.get(`/audit/adjustments/${a}`);
  console.log(
    'detalle:',
    Object.keys(d.json).join(', '),
    '\n evidencia:',
    JSON.stringify(d.json.evidence ?? d.json.attachments).slice(0, 500),
  );
  const evId = (d.json.evidence ?? d.json.attachments ?? [])[0]?.id;
  for (const u of [
    `/audit/adjustments/${a}/evidence`,
    `/audit/adjustments/${a}/evidence/${evId}`,
    `/audit/adjustments/${a}/evidence/${evId}/download`,
  ])
    say(`GET ${u.replace(a, ':id').replace(evId, ':ev')}`, await o.get(u));
  datos('ajuste', { id: a });
}
const c = await persona(E, 'accountant');
say(
  'El Contador de fábrica propone un ajuste',
  await c.post('/audit/adjustments', cuerpo),
);
