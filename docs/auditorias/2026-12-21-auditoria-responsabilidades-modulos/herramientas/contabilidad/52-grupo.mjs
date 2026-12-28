/** C — consolidación con una filial: ¿qué avisa y dónde se corrige? (Conta33P) */
import { persona, lista, datos } from './api.mjs';
const E = 'Conta33P';
const o = await persona(E, 'owner');
const A = datos(`cuentas-${E}`);
const say = (l, r) =>
  console.log(
    `${l} → HTTP ${r.status} ${r.key ?? ''} ${r.ok ? '' : JSON.stringify(r.json?.fieldErrors ?? r.json?.params ?? r.json).slice(0, 320)}`,
  );
let g = datos('grupo');
if (!g) {
  say(
    'Confirmar identidad',
    await o.post('/auth/step-up', {
      scope: 'manage_roles',
      password: 'QaVerificador!2026',
    }),
  );
  const base = 130000000 + (Date.now() % 9999999);
  const w = [7, 9, 8, 6, 5, 4, 3, 2];
  const ocho = String(base).slice(0, 8);
  const s = [...ocho].reduce((a, c, i) => a + Number(c) * w[i], 0) % 11;
  const dv = s === 0 ? 2 : s === 1 ? 1 : 11 - s;
  const c = await o.post('/organizations/subsidiaries', {
    legalName: 'QA- Filial Santiago',
    taxId: `${ocho}${dv}`,
    country: 'DO',
    ownership: 80,
  });
  say('Alta de la filial', c);
  if (!c.ok) process.exit(1);
  g = datos('grupo', { id: c.json.subsidiaryOrganizationId });
}
const h = { 'x-virtex-organization': g.id };
const cf = lista((await o.get('/chart-of-accounts', h)).json);
const jf = lista((await o.get('/journals', h)).json);
const f = (c) => cf.find((x) => x.code === c);
console.log('filial: cuentas', cf.length, 'diarios', jf.length);
if (!g.cuenta) {
  const padre =
    f('5000') ?? cf.find((x) => x.type === 'EXPENSE' && !x.isPostable);
  const otra = f('5600');
  const n = await o.post(
    '/chart-of-accounts',
    {
      segments: ['5990'],
      name: 'QA- Vigilancia',
      type: otra.type,
      category: otra.category,
      nature: otra.nature,
      parentId: otra.parentId ?? padre?.id,
      isPostable: true,
    },
    h,
  );
  say('La filial crea su propia cuenta 5990', n);
  const e = await o.post(
    '/journal-entries',
    {
      date: '2026-12-10',
      description: 'QA- Aporte y vigilancia de la filial',
      journalId: jf.find((x) => x.code === 'GENERAL').id,
      lines: [
        { accountId: f('1110').id, debit: 80000, credit: 0 },
        { accountId: n.json?.id, debit: 20000, credit: 0 },
        { accountId: f('3100').id, debit: 0, credit: 100000 },
      ],
    },
    h,
  );
  say('Asiento en la filial', e);
  g = datos('grupo', { ...g, cuenta: n.json?.id });
}
const r = await o.post('/consolidation/run', { asOfDate: '2026-12-21' });
say('Consolidar', r);
if (r.ok) {
  console.log('avisos', r.json.warnings.length);
  for (const w of r.json.warnings) console.log('  ·', w.code, '|', w.detail);
  console.log(
    'cuadra',
    r.json.balanceSheet.isBalanced,
    r.json.balanceSheet.outOfBalanceBy,
    'participación no controladora',
    r.json.balanceSheet.nonControllingInterests,
  );
}
say('Leer el mapeo por API', await o.get(`/consolidation/mapping/${g.id}`));
