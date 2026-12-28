/** Contabilidad 3 — plantilla, categoría de activos, ajuste de auditoría con su evidencia y fondo de caja, para poder abrir todas las pantallas. */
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
paso(
  'Fondo de caja',
  await o.post('/journal-entries', {
    date: '2026-01-06',
    description: 'QA- Fondo de caja',
    journalId: J.GENERAL,
    lines: [
      { accountId: id('1110'), debit: 50000, credit: 0 },
      { accountId: id('1120'), debit: 0, credit: 50000 },
    ],
  }),
);
out.template = paso(
  'Plantilla',
  await o.post('/journal-entry-templates', {
    name: 'QA- Alquiler del local',
    description: 'QA- Alquiler mensual',
    lines: [
      { accountId: id('5300'), type: 'DEBIT', percentage: 100 },
      { accountId: id('1120'), type: 'CREDIT', percentage: 100 },
    ],
  }),
)?.id;
out.category = paso(
  'Categoría de activos',
  await o.post('/fixed-assets/categories', {
    code: 'VEH',
    name: 'QA- Vehículos',
    usefulLifeMonths: 60,
    depreciationMethod: 'STRAIGHT_LINE',
    assetAccountId: id('1210'),
    accumulatedDepreciationAccountId: id('1220'),
    depreciationExpenseAccountId: id('5500'),
  }),
)?.id;
if (!out.category) {
  const l = lista((await o.get('/fixed-asset-categories')).json);
  console.log('categorías', l.length);
  const r = await o.post('/fixed-asset-categories', {
    code: 'VEH',
    name: 'QA- Vehículos',
    usefulLifeMonths: 60,
    depreciationMethod: 'STRAIGHT_LINE',
    assetAccountId: id('1210'),
    accumulatedDepreciationAccountId: id('1220'),
    depreciationExpenseAccountId: id('5500'),
  });
  out.category = paso('Categoría de activos (otra ruta)', r)?.id;
}
console.log(
  'ruta de aprobación de ajustes:',
  JSON.stringify((await o.get('/audit/adjustments/approval-route')).json),
);
const aj = await o.post('/audit/adjustments', {
  fiscalYearId: fy.id,
  date: '2026-11-30',
  description: 'QA- Ajuste de auditoría: gasto no registrado',
  journalId: J.GENERAL,
  lines: [
    { accountId: id('5600'), debit: 1500, credit: 0 },
    { accountId: id('2120'), debit: 0, credit: 1500 },
  ],
});
paso(
  'Ajuste de auditoría',
  aj,
  aj.ok ? '' : JSON.stringify(aj.json).slice(0, 300),
);
out.auditAdjustment = aj.json?.id;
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
  paso('  evidencia', ev, ev.ok ? '' : JSON.stringify(ev.json).slice(0, 200));
}
const lst = lista((await o.get('/journal-entries?page=1&pageSize=5')).json);
out.entry = lst[0]?.id;
out.depRun = lista(
  (await o.get('/fixed-assets/depreciation-runs')).json,
)[0]?.id;
out.budget = datos('presupuesto')?.id;
out.recurring = datos('recurrente')?.id;
out.ledger = lista((await o.get('/accounting/ledgers')).json)[0]?.id;
out.journal = J.GENERAL;
out.account = id('1120');
datos('base', out);
console.log(
  Object.entries(out)
    .map(([k, v]) => `${k}:${v ? 'sí' : 'NO'}`)
    .join(' '),
);
