/** C — la cuenta permite decir «Financiamiento»: ¿cambia algo en el estado de flujo? Y qué responde la importación con punto y coma y coma decimal. */
import { DIR, persona, datos } from './api.mjs';
import { readFileSync } from 'node:fs';
const o = await persona('Conta33', 'owner');
const A = datos('cuentas-Conta33');
const B = datos('base');
const cta = (await o.get(`/chart-of-accounts/${B.loanAccount}`)).json;
console.log(
  '2125 hoy: statementMapping =',
  JSON.stringify(cta.statementMapping),
);
const flujo = async (t) => {
  const f = (
    await o.get(
      '/financial-reporting/cash-flow-statement?startDate=2026-01-01&endDate=2026-12-31',
    )
  ).json;
  const busca = (x, p = '') => {
    if (!x || typeof x !== 'object') return [];
    if (x.code === '2125' || x.accountCode === '2125')
      return [p + ':' + JSON.stringify(x).slice(0, 160)];
    return Object.entries(x).flatMap(([k, v]) => busca(v, `${p}/${k}`));
  };
  console.log(
    t,
    '\n  2125 está en',
    busca(f).join(' ; '),
    '\n  neto operación',
    f.operating?.net ?? f.operating?.total,
    'inversión',
    f.investing?.net ?? f.investing?.total,
    'financiamiento',
    f.financing?.net ?? f.financing?.total,
  );
};
await flujo('ANTES');
for (const v of ['FINANCING']) {
  const r = await o.patch(`/chart-of-accounts/${B.loanAccount}`, {
    statementMapping: { ...(cta.statementMapping ?? {}), cashFlowCategory: v },
    reasonForChange: 'QA- clasificar el préstamo como financiamiento',
  });
  console.log(
    'PATCH categoría',
    v,
    '→',
    r.status,
    r.key ?? '',
    JSON.stringify(r.json?.fieldErrors ?? r.json?.statementMapping ?? '').slice(
      0,
      200,
    ),
  );
}
await flujo('DESPUÉS de marcar 2125 como Financiamiento');
const r = await o.patch(`/chart-of-accounts/${B.loanAccount}`, {
  statementMapping: cta.statementMapping ?? {},
  reasonForChange: 'QA- vuelve a como estaba',
});
console.log('restaurar →', r.status, r.key ?? '');
const f = new FormData();
f.append(
  'file',
  new Blob([readFileSync(`${DIR}/archivos/QA-asientos-punto-y-coma.csv`)], {
    type: 'text/csv',
  }),
  'QA-asientos-punto-y-coma.csv',
);
const h = await o.post('/journal-entries/import/headers', f);
console.log(
  'import/headers con «;» y coma decimal →',
  h.status,
  h.key ?? '',
  JSON.stringify(h.json).slice(0, 260),
);
