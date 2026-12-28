/** C — importar y recurrentes: ¿pasan por la aprobación? ¿el mismo archivo entra dos veces? */
import { persona, lista, datos } from './api.mjs';
const E = 'Conta33';
const p = await persona(E, 'auxiliar');
const o = await persona(E, 'owner');
const A = datos(`cuentas-${E}`);
const id = (c) => A[c].id;
const res = datos('aprobacion-b');
const J = Object.fromEntries(
  lista((await p.get('/journals')).json).map((j) => [j.code, j.id]),
);
const fin = res.fin ? await p.get(`/journal-entries/${res.fin}`) : null;
console.log(
  '4. ajuste de fin de período guardado como',
  JSON.stringify(res.fin),
  fin?.json?.status,
  fin?.json?.entryNumber,
);
const csv = [
  'fecha,descripcion,cuenta,debito,credito,referencia',
  '2026-12-11,QA- Honorarios importados,5600,300000.00,0,QA-IMP-1',
  '2026-12-11,QA- Honorarios importados,1120,0,300000.00,QA-IMP-1',
].join('\n');
const file = () => {
  const f = new FormData();
  f.append('file', new Blob([csv], { type: 'text/csv' }), 'qa-asientos.csv');
  return f;
};
const h = await p.post('/journal-entries/import/headers', file());
console.log('cabeceras', h.status, JSON.stringify(h.json));
for (const vez of [1, 2]) {
  const f = file();
  f.append(
    'columnMapping',
    JSON.stringify({
      entryId: 'referencia',
      date: 'fecha',
      description: 'descripcion',
      accountCode: 'cuenta',
      debit: 'debito',
      credit: 'credito',
    }),
  );
  f.append('dateFormat', 'yyyy-MM-dd');
  f.append('decimalSeparator', '.');
  const pv = await p.post('/journal-entries/import/preview', f);
  console.log(
    `vista previa (${vez}) → HTTP`,
    pv.status,
    pv.key ?? '',
    JSON.stringify(pv.json).slice(0, 420),
  );
  if (pv.ok) {
    const c = await p.post('/journal-entries/import/confirm', {
      batchId: pv.json.batchId,
    });
    console.log(
      `confirmar (${vez}) → HTTP`,
      c.status,
      c.key ?? '',
      JSON.stringify(c.json).slice(0, 300),
    );
  }
}
const l = lista(
  (await o.get('/journal-entries?page=1&pageSize=20&search=importados')).json,
);
console.log(
  'asientos «importados»:',
  JSON.stringify(
    l.map((e) => [
      e.entryNumber,
      e.status,
      e.description,
      e.totalDebit ?? e.total,
    ]),
  ),
);
