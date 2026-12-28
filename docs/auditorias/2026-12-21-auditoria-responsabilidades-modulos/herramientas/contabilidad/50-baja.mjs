/** C — baja de un activo con convención diaria: lo que anuncia la pantalla frente a lo que contabiliza el servidor (Conta33P). */
import { persona, lista, datos } from './api.mjs';
const E = 'Conta33P';
const o = await persona(E, 'owner');
const A = datos(`cuentas-${E}`);
const id = (c) => A[c]?.id;
const say = (l, r) =>
  console.log(
    `${l} → HTTP ${r.status} ${r.key ?? ''} ${r.ok ? '' : JSON.stringify(r.json?.fieldErrors ?? r.json?.params ?? r.json).slice(0, 320)}`,
  );
let d = datos('baja-diaria');
if (!d) {
  const a = await o.post('/fixed-assets', {
    name: 'QA- Servidor de archivos',
    acquisitionDate: '2026-12-01',
    inServiceDate: '2026-12-01',
    cost: 120000,
    residualValue: 0,
    usefulLifeMonths: 36,
    depreciationMethod: 'STRAIGHT_LINE',
    depreciationConvention: 'DAILY',
    assetAccountId: id('1210'),
    accumulatedDepreciationAccountId: id('1220'),
    depreciationExpenseAccountId: id('5500'),
    capitalization: { method: 'POSTED', offsetAccountId: id('1120') },
  });
  say('Alta del activo con convención diaria', a);
  d = datos('baja-diaria', { asset: a.json?.id, number: a.json?.number });
}
const cuentas = lista((await o.get('/chart-of-accounts')).json);
const g =
  cuentas.find(
    (x) => x.type === 'REVENUE' && x.isPostable && x.code.startsWith('42'),
  ) ?? cuentas.find((x) => x.type === 'REVENUE' && x.isPostable);
const p = cuentas.find((x) => x.code === '5600');
console.log('cuentas', id('1120') && '1120', g.code, p.code);
datos('baja-diaria', {
  ...d,
  gain: g.id,
  gainCode: g.code,
  loss: p.id,
  lossCode: p.code,
});
const s = await o.get(`/fixed-assets/${d.asset}/schedule`);
say('Calendario', s);
console.log(JSON.stringify(s.json).slice(0, 600));
if (process.argv[2] === 'registrar') {
  const cuerpo = {
    disposalDate: '2026-12-20',
    salePrice: 118000,
    disposalReason: 'QA- Venta del equipo',
    cashAccountId: id('1120'),
  };
  say(
    'Baja con la cuenta de pérdida, la única que pide la pantalla',
    await o.post(`/fixed-assets/${d.asset}/dispose`, {
      ...cuerpo,
      lossOnDisposalAccountId: p.id,
    }),
  );
  const b = await o.post(`/fixed-assets/${d.asset}/dispose`, {
    ...cuerpo,
    gainOnDisposalAccountId: g.id,
  });
  say('Baja con la cuenta de ganancia', b);
  const e = b.json?.disposalJournalEntryId;
  datos('baja-diaria', { ...datos('baja-diaria'), entry: e });
  const j = (await o.get(`/journal-entries/${e}`)).json;
  console.log(j.entryNumber, j.status, j.systemReason);
  for (const l of j.lines)
    console.log('  ', l.account?.code ?? l.accountId, l.debit, l.credit);
  say(
    'Reversar el asiento de la baja',
    await o.post(`/journal-entries/${e}/reverse`, {
      reversalDate: '2026-12-21',
      reason: 'QA- Baja equivocada, el equipo sigue aquí',
    }),
  );
  say(
    'Volver a poner el activo en uso',
    await o.patch(`/fixed-assets/${d.asset}`, { status: 'IN_USE' }),
  );
}
