/** Impuestos en Conta33P: ¿se puede borrar una tasa en uso?, ¿cambiar su porcentaje sin dejar historia? */
import { persona, lista, datos } from './api.mjs';
const o = await persona('Conta33P', 'owner');
const l = lista((await o.get('/taxes')).json);
console.log(
  'tasas:',
  l.map((t) => `${t.name} ${t.rate}% ${t.effectiveFrom ?? '—'}`).join(' | '),
);
const n = await o.post('/taxes', {
  name: 'QA- Impuesto temporal',
  rate: 5,
  type: 'Porcentaje',
  countryCode: 'DO',
});
console.log('crear →', n.status, n.key ?? n.json?.id);
const id = n.json?.id;
const u = await o.patch(`/taxes/${id}`, { rate: 7 });
console.log(
  'cambiar 5 % por 7 % →',
  u.status,
  u.key ?? u.json?.rate,
  '| vigencia:',
  u.json?.effectiveFrom ?? 'sin fecha',
);
const cli = lista((await o.get('/customers')).json);
console.log(
  'clientes',
  cli.length,
  Object.keys(cli[0] ?? {})
    .filter((k) => /tax/i.test(k))
    .join(','),
);
const inv = lista((await o.get('/invoices')).json);
console.log(
  'facturas',
  inv
    .map(
      (i) => `${i.number ?? i.invoiceNumber ?? i.id.slice(0, 6)}:${i.status}`,
    )
    .join(' '),
);
const d = await o.del(`/taxes/${id}`);
console.log('borrar →', d.status, d.key ?? 'sin aviso');
