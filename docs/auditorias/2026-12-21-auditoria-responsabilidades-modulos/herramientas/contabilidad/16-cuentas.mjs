/** C — reglas de la cuenta: inactiva, vencida, con movimientos, de control y «del sistema». */
import { persona, lista, datos } from './api.mjs';
const E = 'Conta33';
const p = await persona(E, 'auxiliar');
const o = await persona(E, 'owner');
const A = datos(`cuentas-${E}`);
const id = (c) => A[c]?.id ?? extra[c];
const extra = {};
const J = Object.fromEntries(
  lista((await p.get('/journals')).json).map((j) => [j.code, j.id]),
);
const say = (l, r) =>
  console.log(
    `${l} → HTTP ${r.status} ${r.json?.status ?? ''} ${r.json?.entryNumber ?? ''} ${r.key ?? ''} ${r.ok ? '' : JSON.stringify(r.json?.params ?? r.json?.fieldErrors ?? '').slice(0, 200)}`,
  );
const asiento = (code, monto, date = '2026-12-12', who = p) =>
  who.post('/journal-entries', {
    date,
    description: `QA- Cargo a la cuenta ${code}`,
    journalId: J.GENERAL,
    lines: [
      { accountId: id(code), debit: monto, credit: 0 },
      { accountId: id('1120'), debit: 0, credit: monto },
    ],
  });
const nueva = async (code, name, more = {}) => {
  const r = await o.post('/chart-of-accounts', {
    segments: [code],
    name,
    type: 'EXPENSE',
    category: 'OPERATING_EXPENSE',
    nature: 'DEBIT',
    parentId: id('5000'),
    isPostable: true,
    ...more,
  });
  extra[code] = r.json?.id;
  say(`Cuenta ${code} «${name}»`, r);
  return r.json;
};
await nueva('5410', 'QA- Teléfono');
await nueva('5420', 'QA- Contrato vencido', { effectiveTo: '2026-06-30' });
await nueva('5430', 'QA- Cuenta sin uso');
say('1. Asiento en 5410', await asiento('5410', 500));
say(
  '2. «Desactivar» 5410, que tiene movimientos (PATCH …/deactivate)',
  await o.patch(`/chart-of-accounts/${id('5410')}/deactivate`),
);
const cur = (await o.get(`/chart-of-accounts/${id('5410')}`)).json;
say(
  '3. Guardar la ficha de 5410 con isActive=false (lo que envía la pantalla)',
  await o.patch(`/chart-of-accounts/${id('5410')}`, {
    isActive: false,
    version: cur.version,
    reasonForChange: 'QA- ya no se usa',
  }),
);
console.log(
  '   isActive ahora:',
  (await o.get(`/chart-of-accounts/${id('5410')}`)).json?.isActive,
);
say('4. Asiento en 5410, ya inactiva', await asiento('5410', 700));
say('5. Asiento en 5420, vencida el 30/06', await asiento('5420', 800));
const chico = await asiento('5410', 5);
say('6a. Asiento pequeño', chico);
say(
  '6b. Corregirlo para mover la cuenta vencida 5420',
  await p.patch(`/journal-entries/${chico.json?.id}`, {
    date: '2026-12-12',
    description: 'QA- Cargo corregido a cuenta vencida',
    journalId: J.GENERAL,
    modificationReason: 'QA- cambio de cuenta',
    lines: [
      { accountId: id('5420'), debit: 5, credit: 0 },
      { accountId: id('1120'), debit: 0, credit: 5 },
    ],
  }),
);
// Cuentas de control: Clientes y Proveedores.
say(
  '7. Asiento manual en Clientes (1130) contra Ventas',
  await p.post('/journal-entries', {
    date: '2026-12-13',
    description: 'QA- Asiento manual en la cuenta de clientes',
    journalId: J.GENERAL,
    lines: [
      { accountId: id('1130'), debit: 50000, credit: 0 },
      { accountId: id('4100'), debit: 0, credit: 50000 },
    ],
  }),
);
// ¿Se le puede quitar a una cuenta su condición «del sistema»?
const sys = (await o.get(`/chart-of-accounts/${id('5900')}`)).json;
console.log('5900 isSystemAccount', sys.isSystemAccount, 'rol', sys.systemRole);
const cxc = (await o.get(`/chart-of-accounts/${id('1155')}`)).json;
console.log(
  '1155 isSystemAccount',
  cxc.isSystemAccount,
  'rol',
  cxc.systemRole,
  'versión',
  cxc.version,
);
say(
  '8. Quitar a 1155 la marca «del sistema» y su rol',
  await o.patch(`/chart-of-accounts/${id('1155')}`, {
    isSystemAccount: false,
    systemRole: null,
    version: cxc.version,
    reasonForChange: 'QA- prueba',
  }),
);
const cxc2 = (await o.get(`/chart-of-accounts/${id('1155')}`)).json;
console.log(
  '1155 ahora: isSystemAccount',
  cxc2.isSystemAccount,
  'rol',
  cxc2.systemRole,
);
datos('cuentas-extra', extra);
