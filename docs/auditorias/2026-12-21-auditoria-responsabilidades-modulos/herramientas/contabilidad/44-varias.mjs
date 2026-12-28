/** C — diario del sistema usado a mano; estructura de segmentos con cuentas creadas. */
import { persona, lista, datos } from './api.mjs';
const E = 'Conta33P';
const o = await persona(E, 'owner');
const c = await persona(E, 'accountant');
const A = datos(`cuentas-${E}`);
const id = (x) => A[x]?.id;
const say = (l, r) =>
  console.log(
    `${l} → HTTP ${r.status} ${r.json?.status ?? ''} ${r.json?.entryNumber ?? ''} ${r.key ?? ''} ${r.ok ? '' : JSON.stringify(r.json?.fieldErrors ?? r.json?.params ?? '').slice(0, 260)}`,
  );
const J = Object.fromEntries(
  lista((await o.get('/journals')).json).map((j) => [j.code, j.id]),
);
for (const code of ['VENTAS', 'CIERRE', 'NOMINA'])
  say(
    `Contador: asiento manual en el diario ${code}`,
    await c.post('/journal-entries', {
      date: '2026-12-10',
      description: `QA- Asiento manual en ${code}`,
      journalId: J[code],
      lines: [
        { accountId: id('5600'), debit: 5, credit: 0 },
        { accountId: id('1120'), debit: 0, credit: 5 },
      ],
    }),
  );
const seg = lista((await o.get('/chart-of-accounts/segment-definitions')).json);
console.log(
  'segmentos hoy:',
  JSON.stringify(seg.map((s) => [s.name, s.length])),
);
const r = await o.post('/chart-of-accounts/segment-definitions', {
  segments: [
    { name: 'Cuenta', order: 0, length: 4, isRequired: true },
    { name: 'QA- Sucursal', order: 1, length: 2, isRequired: true },
  ],
});
say('Cambiar la estructura con 60 cuentas creadas', r);
if (!r.ok) console.log(JSON.stringify(r.json).slice(0, 300));
console.log(
  'segmentos después:',
  JSON.stringify(
    lista((await o.get('/chart-of-accounts/segment-definitions')).json).map(
      (s) => [s.name, s.length],
    ),
  ),
);
