/** C — segunda parte: guardar la ficha con «activa» apagada; fusionar una cuenta con rol; asiento en cuenta inactiva. */
import { persona, lista, datos } from './api.mjs';
const E = 'Conta33';
const p = await persona(E, 'auxiliar');
const o = await persona(E, 'owner');
const A = datos(`cuentas-${E}`);
const extra = datos('cuentas-extra');
const id = (c) => A[c]?.id ?? extra[c];
const J = Object.fromEntries(
  lista((await p.get('/journals')).json).map((j) => [j.code, j.id]),
);
const say = (l, r) =>
  console.log(
    `${l} → HTTP ${r.status} ${r.json?.status ?? ''} ${r.json?.entryNumber ?? ''} ${r.key ?? ''} ${r.ok ? '' : JSON.stringify(r.json?.fieldErrors ?? r.json?.params ?? '').slice(0, 260)}`,
  );
const asiento = (code, monto) =>
  p.post('/journal-entries', {
    date: '2026-12-12',
    description: `QA- Cargo a la cuenta ${code}`,
    journalId: J.GENERAL,
    lines: [
      { accountId: id(code), debit: monto, credit: 0 },
      { accountId: id('1120'), debit: 0, credit: monto },
    ],
  });
say(
  'Guardar la ficha de 5410 con isActive=false',
  await o.patch(`/chart-of-accounts/${id('5410')}`, {
    isActive: false,
    reasonForChange: 'QA- ya no se usa',
  }),
);
console.log(
  '   isActive ahora:',
  (await o.get(`/chart-of-accounts/${id('5410')}`)).json?.isActive,
);
say('Asiento en 5410, ya inactiva', await asiento('5410', 700));
const c1155 = (await o.get(`/chart-of-accounts/${id('1155')}`)).json;
say(
  'Quitar a 1155 su rol',
  await o.patch(`/chart-of-accounts/${id('1155')}`, {
    systemRole: null,
    reasonForChange: 'QA- prueba',
  }),
);
say(
  'Cambiar el rol de 1155 por otro que ya usa Bancos',
  await o.patch(`/chart-of-accounts/${id('1155')}`, {
    systemRole: 'BANK',
    reasonForChange: 'QA- prueba',
  }),
);
const ahora = (await o.get(`/chart-of-accounts/${id('1155')}`)).json;
console.log('   1155 rol ahora:', ahora.systemRole);
if (ahora.systemRole !== c1155.systemRole)
  say(
    '   …devuelto',
    await o.patch(`/chart-of-accounts/${id('1155')}`, {
      systemRole: c1155.systemRole,
      reasonForChange: 'QA- devolver',
    }),
  );
const pv = await o.get(
  `/chart-of-accounts/merge/preview?sourceAccountId=${id('1130')}&destinationAccountId=${id('1160')}`,
);
console.log(
  'Vista previa de fusionar Clientes (1130) en Gastos anticipados (1160) → HTTP',
  pv.status,
  JSON.stringify({
    blockers: pv.json?.blockers,
    warnings: pv.json?.warnings,
    monto: pv.json?.reclassifiedAmount,
    k: pv.key,
  }),
);
