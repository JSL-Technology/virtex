/**
 * Contabilidad 1/… — los flujos normales de una empresa pequeña durante 2026, por la API HTTP real:
 * capital, dimensión, 130 depósitos en Bancos, alquiler por centro de costo, venta a crédito con B02 y su cobro,
 * factura de proveedor y su pago, préstamo a corto plazo, compra de un equipo y su depreciación.
 */
import { persona, lista, paso, datos } from './api.mjs';
const E = 'Conta33';
const p = await persona(E, 'owner');
const A = datos(`cuentas-${E}`);
const id = (code) => A[code].id;
const J = Object.fromEntries(
  lista((await p.get('/journals')).json).map((j) => [j.code, j.id]),
);
const dia = (d) =>
  new Date(Date.now() - 4 * 3600e3 + d * 864e5).toISOString().slice(0, 10);
const hoy = dia(0);
const asiento = (date, description, lines, extra = {}) =>
  p.post('/journal-entries', {
    date,
    description,
    journalId: J.GENERAL,
    lines: lines.map(([code, debit, credit, more]) => ({
      accountId: typeof code === 'string' && A[code] ? id(code) : code,
      debit,
      credit,
      ...more,
    })),
    ...extra,
  });
const out = datos('base') ?? {};

out.capital = paso(
  'Aporte de capital',
  await asiento('2026-01-05', 'QA- Aporte de capital de los socios', [
    ['1120', 2000000, 0],
    ['3100', 0, 2000000],
  ]),
)?.id;
out.dim = paso(
  'Dimensión Centro de Costo',
  await p.post('/dimensions', {
    name: 'Centro de Costo',
    values: [
      { value: 'ADM', name: 'Administración' },
      { value: 'VEN', name: 'Ventas' },
      { value: 'ALM', name: 'Almacén' },
    ],
  }),
)?.id;
const CC = (v) => ({ dimensions: { 'Centro de Costo': v } });

// Alquiler de enero a noviembre: 45,000 repartidos en dos centros de costo.
for (let m = 1; m <= 11; m++) {
  const r = await asiento(
    `2026-${String(m).padStart(2, '0')}-02`,
    `QA- Alquiler de ${m}/2026`,
    [
      ['5300', 30000, 0, CC('ADM')],
      ['5300', 15000, 0, CC('VEN')],
      ['1120', 0, 45000],
    ],
  );
  if (!r.ok) paso('  alquiler ' + m, r);
}
console.log('ok  Alquiler ×11');

// 130 depósitos diarios de ventas al contado en Bancos: más de 100 líneas en una cuenta, como cualquier empresa.
let fallos = 0;
const t0 = Date.now();
for (let k = 0; k < 130; k++) {
  const d = new Date(Date.UTC(2026, 1, 1 + Math.floor(k * 2.4)))
    .toISOString()
    .slice(0, 10);
  const monto = 4000 + (k % 13) * 350;
  const r = await asiento(d, `QA- Depósito de ventas al contado ${d}`, [
    ['1120', monto, 0],
    ['4100', 0, monto, CC('VEN')],
  ]);
  if (!r.ok) {
    fallos++;
    if (fallos < 3) paso('  depósito', r);
  }
}
console.log(
  `ok  Depósitos ×130 (${fallos} fallos, ${Math.round((Date.now() - t0) / 130)} ms cada uno)`,
);

// Préstamo bancario a un año: pasivo corriente. El catálogo de fábrica no trae cuenta para él.
const loan = paso(
  'Cuenta 2125 Préstamos bancarios a corto plazo',
  await p.post('/chart-of-accounts', {
    segments: ['2125'],
    name: 'Préstamos bancarios a corto plazo',
    type: 'LIABILITY',
    category: 'CURRENT_LIABILITY',
    nature: 'CREDIT',
    parentId: id('2100'),
    isPostable: true,
  }),
);
out.loanAccount = loan?.id;
datos('base', out);
