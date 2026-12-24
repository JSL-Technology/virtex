/** C — un presupuesto por centro de costo (la API lo admite) y lo que le pasa al guardarlo desde la pantalla (Conta33). */
import { persona, lista, datos } from './api.mjs';
const E = 'Conta33';
const o = await persona(E, 'owner');
const A = datos(`cuentas-${E}`);
const say = (l, r) =>
  console.log(
    `${l} → HTTP ${r.status} ${r.key ?? ''} ${r.ok ? '' : JSON.stringify(r.json?.fieldErrors ?? r.json?.params ?? r.json).slice(0, 320)}`,
  );
const modo = process.argv[2] ?? 'crear';
if (modo === 'crear') {
  const b = await o.post('/budgets', {
    name: 'QA- Publicidad de ventas',
    period: '2026-10',
    lines: [
      {
        accountId: A['5600'].id,
        amount: 5000,
        dimensions: { 'Centro de Costo': 'VEN' },
      },
    ],
  });
  say('Presupuesto por centro de costo', b);
  if (b.ok) datos('presupuesto-dim', { id: b.json.id });
}
const { id } = datos('presupuesto-dim');
const r = await o.get(`/budgets/${id}`);
console.log(
  modo,
  JSON.stringify(
    r.json.lines.map((l) => ({
      cuenta: l.account?.code,
      amount: l.amount,
      dimensions: l.dimensions,
    })),
  ),
  'versión',
  r.json.version,
);
if (modo === 'borrar') say('Eliminar', await o.del(`/budgets/${id}`));
