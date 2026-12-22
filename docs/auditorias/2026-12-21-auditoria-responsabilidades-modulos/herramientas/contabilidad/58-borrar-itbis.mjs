/** Conta33P: ¿qué pasa si se borra la tasa oficial ITBIS 18 %? Se vuelve a crear al final. */
import { persona, lista, datos } from './api.mjs';
const o = await persona('Conta33P', 'owner');
const t = lista((await o.get('/taxes')).json).find(
  (x) => Number(x.rate) === 18,
);
const cli = lista((await o.get('/customers')).json)[0];
const hoy = '2026-12-22';
const cuerpo = {
  customerId: cli.id,
  issueDate: hoy,
  dueDate: hoy,
  lineItems: [
    {
      description: 'QA- Servicio gravado',
      quantity: 1,
      unitPrice: 100,
      taxRate: 0.18,
    },
  ],
};
const c1130 = datos('cuentas-Conta33P')['1130'].id;
const a0 = await o.patch(`/chart-of-accounts/${c1130}`, {
  isActive: true,
  reasonForChange: 'QA- prueba de impuestos',
});
const u0 = await o.patch(`/chart-of-accounts/${c1130}/unblock`, {});
console.log('1130 utilizable para la prueba →', a0.status, u0.status);
const probar = async (r) => {
  const f = await o.post('/invoices', cuerpo);
  console.log(
    r,
    '→ borrador al 18 %: HTTP',
    f.status,
    f.key ?? f.json?.status,
    '|',
    JSON.stringify(f.json).slice(0, 260),
  );
  return f;
};
await probar('con la tasa');
const d = await o.del(`/taxes/${t.id}`);
console.log('borrar «ITBIS 18%» → HTTP', d.status, d.key ?? 'sin objeción');
await probar('sin la tasa');
const r = await o.post('/taxes', {
  name: t.name,
  rate: 18,
  type: t.type,
  countryCode: t.countryCode ?? 'DO',
  effectiveFrom: t.effectiveFrom ?? undefined,
});
console.log('volver a crearla → HTTP', r.status, r.key ?? '');
await probar('otra vez con la tasa');

const b = await o.patch(`/chart-of-accounts/${c1130}/block`, {});
console.log('1130 vuelve a quedar bloqueada →', b.status);
