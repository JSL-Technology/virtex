/** C — ¿se pueden borrar diarios que el propio producto usa? ¿y cambiar la estructura de segmentos con cuentas creadas? */
import { persona, lista, datos } from './api.mjs';
const E = 'Conta33P';
const o = await persona(E, 'owner');
const say = (l, r) =>
  console.log(
    `${l} → HTTP ${r.status} ${r.key ?? ''} ${r.ok ? '' : JSON.stringify(r.json?.params ?? '').slice(0, 200)}`,
  );
const js = lista((await o.get('/journals')).json);
console.log(js.map((j) => `${j.code}${j.isSystem ? '*' : ''}`).join(' '));
for (const code of ['ACT-FIJOS', 'AJU-INF', 'CIERRE']) {
  const j = js.find((x) => x.code === code);
  if (j) say(`Borrar el diario ${code}`, await o.del(`/journals/${j.id}`));
}
console.log(
  'quedan:',
  lista((await o.get('/journals')).json)
    .map((j) => j.code)
    .join(' '),
);
const seg = await o.get('/chart-of-accounts/segment-definitions');
console.log('segmentos:', JSON.stringify(seg.json).slice(0, 300));
