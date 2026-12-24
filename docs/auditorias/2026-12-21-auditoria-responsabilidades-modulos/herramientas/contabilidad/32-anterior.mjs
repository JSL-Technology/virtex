/** C — resultado de un año anterior sin cerrar: ¿se presenta como «del ejercicio»? Y qué le pasa al segundo libro. */
import { persona, lista, datos } from './api.mjs';
const E = 'Conta33P';
const o = await persona(E, 'owner');
const A = datos(`cuentas-${E}`);
const id = (c) => A[c]?.id;
const J = Object.fromEntries(
  lista((await o.get('/journals')).json).map((j) => [j.code, j.id]),
);
const libros = lista((await o.get('/accounting/ledgers')).json);
console.log(
  'libros:',
  JSON.stringify(
    libros.map((l) => [l.name, l.currency, l.isDefault, l.isActive]),
  ),
);
const say = (l, r) =>
  console.log(
    `${l} → HTTP ${r.status} ${r.json?.status ?? ''} ${r.json?.entryNumber ?? ''} ${r.key ?? ''} ${r.ok ? '' : JSON.stringify(r.json?.fieldErrors ?? r.json?.params ?? '').slice(0, 260)}`,
  );
const asiento = (date, d, lines) =>
  o.post('/journal-entries', {
    date,
    description: d,
    journalId: J.GENERAL,
    lines: lines.map(([c, x, y]) => ({
      accountId: id(c),
      debit: x,
      credit: y,
    })),
  });
const ver = async (label, more = '') => {
  const bg = (
    await o.get(`/financial-reporting/balance-sheet?asOfDate=2026-12-31${more}`)
  ).json;
  const er = (
    await o.get(
      `/financial-reporting/income-statement?startDate=2026-01-01&endDate=2026-12-31${more}`,
    )
  ).json;
  console.log(
    label,
    '· libro',
    bg.ledger?.name,
    '· activos',
    bg.assets?.total,
    '· «Resultado del ejercicio» en el balance',
    bg.equity?.unclosedResult,
    '· resultado neto 2026',
    er.netIncome,
  );
};
const viejo = libros.find((l) => !l.isDefault);
const nuevo = libros.find((l) => l.isDefault);
await ver('libro por defecto   ');
await ver('libro anterior      ', `&ledgerId=${viejo.id}`);
say(
  'Asiento nuevo tras el cambio',
  await asiento('2026-07-15', 'QA- Ventas tras el cambio de libro', [
    ['1120', 7000, 0],
    ['4100', 0, 7000],
  ]),
);
await ver('libro por defecto   ');
await ver('libro anterior      ', `&ledgerId=${viejo.id}`);
say(
  'Volver al libro anterior',
  await o.patch(`/accounting/ledgers/${viejo.id}`, { isDefault: true }),
);
for (const c of ['1120', '4100'])
  say(
    `Vigencia de ${c} desde 2025`,
    await o.patch(`/chart-of-accounts/${id(c)}`, {
      effectiveFrom: '2025-01-01',
      reasonForChange: 'QA- cargar 2025',
    }),
  );
say(
  'Ventas de 2025 (100,000)',
  await asiento('2025-06-15', 'QA- Ventas de 2025', [
    ['1120', 100000, 0],
    ['4100', 0, 100000],
  ]),
);
await ver('con 2025 sin cerrar ');
