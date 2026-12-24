/** C — estados financieros: ¿cuadran entre sí? ¿qué pasa al filtrar por dimensión? ¿dónde cae un préstamo a corto plazo en el flujo de efectivo? */
import { persona, lista, datos } from './api.mjs';
const E = process.argv[2] ?? 'Conta33';
const o = await persona(E, 'owner');
const F = 'startDate=2026-01-01&endDate=2026-12-31';
const g = async (u) => {
  const r = await o.get(u);
  if (!r.ok) console.log('  ', u, '→ HTTP', r.status, r.key);
  return r.json;
};
const bg = await g('/financial-reporting/balance-sheet?asOfDate=2026-12-31');
const er = await g(`/financial-reporting/income-statement?${F}`);
const bc = await g(`/financial-reporting/trial-balance?${F}`);
const fe = await g(`/financial-reporting/cash-flow-statement?${F}`);
const esc = (x) =>
  JSON.stringify(x, (k, v) => (Array.isArray(v) ? `[${v.length}]` : v)).slice(
    0,
    700,
  );
console.log('BALANCE  ', esc(bg));
console.log('RESULTADO', esc(er));
console.log('BALANZA  ', esc(bc));
console.log('FLUJO    ', esc(fe));
const dim = encodeURIComponent('Centro de Costo=ADM');
const bgd = await g(
  `/financial-reporting/balance-sheet?asOfDate=2026-12-31&dimension=${dim}`,
);
console.log('BALANCE por centro ADM', esc(bgd));
const show = (o2, depth = 0) => {
  for (const [k, v] of Object.entries(o2 ?? {}))
    if (Array.isArray(v))
      v.forEach((x) =>
        console.log(
          ' '.repeat(depth * 2),
          k,
          x.code ?? x.accountCode ?? x.label ?? x.key ?? '',
          typeof x.name === 'object' ? x.name.es : (x.name ?? ''),
          x.amount ?? x.balance ?? '',
        ),
      );
    else if (v && typeof v === 'object') {
      console.log(' '.repeat(depth * 2), k, ':', esc(v));
      if (depth < 2) show(v, depth + 1);
    }
};
console.log('--- flujo de efectivo en detalle');
show(fe);
datos(`estados-${E}`, { bg, er, bc, fe, bgd });
