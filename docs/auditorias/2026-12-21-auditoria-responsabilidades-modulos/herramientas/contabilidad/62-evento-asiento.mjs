/**
 * C-41 — El diseñador de flujos ofrece el evento «Asiento contabilizado». ¿Se dispara con cada asiento contabilizado?
 * Conta33P: un flujo con ese evento, un asiento normal (sin aprobación) y uno que pasa por la política de aprobación.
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
const yo = (await o.get('/auth/session')).json;
const miId = yo.user?.id ?? yo.user?.userId ?? yo.principal?.id;
const s = { eventos: [] };
const evs = (await o.get('/workflow-engine/events')).json;
console.log(
  'eventos que ofrece el diseñador:',
  JSON.stringify(evs)
    .match(/\{[^{}]*journal-entry[^{}]*/)?.[0]
    ?.slice(0, 200),
);
const nodos = [
  { id: 's', type: 'start' },
  {
    id: 't',
    type: 'task',
    name: 'Revisar el asiento',
    config: { assigneeUserId: miId },
  },
  { id: 'fin', type: 'end', name: 'Revisado' },
];
let def = lista((await o.get('/workflow-engine/definitions')).json).find((d) =>
  /QA- Revisar cada asiento/.test(d.name),
);
if (!def) {
  const c = await o.post('/workflow-engine/definitions', {
    name: 'QA- Revisar cada asiento',
    graph: {
      nodes: nodos,
      edges: [
        { id: 'e1', from: 's', to: 't' },
        { id: 'e2', from: 't', to: 'fin' },
      ],
    },
    trigger: { mode: 'event', event: 'journal-entry.posted' },
  });
  console.log(
    'crear el flujo → HTTP',
    c.status,
    c.key ?? '',
    c.ok ? '' : c.text.slice(0, 300),
  );
  def = c.json;
  const pub = await o.post(`/workflow-engine/definitions/${def.id}/publish`);
  console.log(
    'publicarlo → HTTP',
    pub.status,
    pub.key ?? '',
    pub.ok ? '' : pub.text.slice(0, 400),
  );
}
const cuenta = async () =>
  lista((await o.get('/workflow-engine/instances')).json).filter((i) =>
    /Revisar cada asiento/.test(
      i.definitionName ?? i.definition?.name ?? 'QA- Revisar cada asiento',
    ),
  );
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const cuerpo = (desc, monto) => ({
  date: '2026-12-15',
  description: desc,
  journalId: J.GENERAL,
  lines: [
    { accountId: id('1120'), debit: monto, credit: 0 },
    { accountId: id('1110'), debit: 0, credit: monto },
  ],
});
const antes = (await cuenta()).length;
console.log('ejecuciones antes:', antes);
for (let i = 1; i <= 3; i += 1) {
  const a = await p.post(
    '/journal-entries',
    cuerpo(`QA- Asiento normal ${i} para el flujo`, 100 * i),
  );
  console.log(
    `asiento normal de ${100 * i} → HTTP`,
    a.status,
    a.json?.status,
    a.json?.entryNumber,
  );
}
await espera(4000);
const tras = (await cuenta()).length;
console.log('ejecuciones tras 3 asientos contabilizados:', tras);
const g = await p.post(
  '/journal-entries',
  cuerpo('QA- Asiento grande para el flujo', 150000),
);
console.log('asiento de 150,000 → HTTP', g.status, g.json?.status);
const req = lista((await o.get('/workflows/approvals/pending')).json).find(
  (x) => (x.documentId ?? '') === g.json.id,
);
const ap = await o.post(`/workflows/approve/${req.id}`, {
  comment: 'QA- conforme',
});
console.log('se aprueba → HTTP', ap.status);
for (let k = 0; k < 10; k += 1) {
  await espera(1000);
  if ((await cuenta()).length > tras) break;
}
const fin = await cuenta();
console.log('ejecuciones tras aprobar uno:', fin.length);
console.log('la ejecución:', JSON.stringify(fin[0]?.subject));
s.antes = antes;
s.tras = tras;
s.fin = fin.length;
s.instancia = fin[0]?.id;
s.sujeto = fin[0]?.subject;
datos('evento-asiento', s);
