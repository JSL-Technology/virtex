/** C — empresa Conta33P: sin el diario ACT-FIJOS, dar de baja un activo. */
import { persona, lista, datos } from './api.mjs';
const E = 'Conta33P';
const o = await persona(E, 'owner');
const A = datos(`cuentas-${E}`);
const id = (c) => A[c]?.id;
const say = (l, r) =>
  console.log(
    `${l} → HTTP ${r.status} ${r.key ?? ''} ${r.ok ? '' : JSON.stringify(r.json?.fieldErrors ?? r.json?.params ?? r.json).slice(0, 420)}`,
  );
const hoy = new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
const a = await o.post('/fixed-assets', {
  name: 'QA- Computadora',
  acquisitionDate: '2026-12-01',
  inServiceDate: '2026-12-01',
  cost: 60000,
  residualValue: 0,
  usefulLifeMonths: 36,
  depreciationMethod: 'STRAIGHT_LINE',
  assetAccountId: id('1210'),
  accumulatedDepreciationAccountId: id('1220'),
  depreciationExpenseAccountId: id('5500'),
  capitalization: { method: 'POSTED', offsetAccountId: id('1120') },
});
say('Alta del activo', a);
if (!a.ok) {
  const b = await o.post('/fixed-assets', {
    name: 'QA- Computadora',
    acquisitionDate: '2026-12-01',
    inServiceDate: '2026-12-01',
    cost: 60000,
    residualValue: 0,
    usefulLifeMonths: 36,
    depreciationMethod: 'STRAIGHT_LINE',
    assetAccountId: id('1210'),
    accumulatedDepreciationAccountId: id('1220'),
    depreciationExpenseAccountId: id('5500'),
  });
  say('Alta sin capitalización', b);
  a.json = b.json;
}
const acc = lista((await o.get('/chart-of-accounts')).json);
const perd =
  acc.find((x) => x.systemRole === 'LOSS_ON_DISPOSAL') ??
  acc.find((x) => x.type === 'EXPENSE' && x.isPostable);
const d = await o.post(`/fixed-assets/${a.json?.id}/dispose`, {
  disposalDate: hoy,
  salePrice: 0,
  reason: 'QA- Baja de prueba',
  lossAccountId: perd.id,
});
say('Dar de baja sin el diario ACT-FIJOS', d);
if (!d.ok) console.log(JSON.stringify(d.json).slice(0, 600));
datos('baja', { asset: a.json?.id });
