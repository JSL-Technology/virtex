/** Conta33P: un artículo sin existencias, para que el tablero avise. Datos sintéticos. */
import { persona, lista } from './api.mjs';
const o = await persona('Conta33P', 'owner');
const hay = lista((await o.get('/inventory')).json).find((p) =>
  /QA- Papel carta/.test(p.name),
);
if (!hay) {
  const r = await o.post('/inventory', {
    name: 'QA- Papel carta',
    sku: 'QA-PAPEL-33',
    price: 350,
    cost: 200,
    stock: 0,
    kind: 'GOOD',
  });
  console.log(
    'producto → HTTP',
    r.status,
    r.key ?? '',
    r.ok ? '' : r.text.slice(0, 300),
  );
}
console.log(
  'alertas:',
  JSON.stringify((await o.get('/dashboard/alerts')).json),
);
