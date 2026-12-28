/** El informe «journal» de la API: qué trae y en qué orden. Solo lee. */
import { persona } from './api.mjs';
const p = await persona('Conta33', 'owner');
for (const extra of [{}, { includeUnposted: true }]) {
  const r = await p.post('/reports/generate', {
    reportType: 'journal',
    options: {
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      pageSize: 500,
      ...extra,
    },
  });
  if (!r.ok) {
    console.log(r.status, r.key, r.text.slice(0, 300));
    continue;
  }
  const j = r.json;
  const est = {};
  for (const e of j.entries) est[e.status] = (est[e.status] ?? 0) + 1;
  const fechas = j.entries.map((e) => e.date);
  const orden = fechas.every((f, i) => !i || fechas[i - 1] <= f);
  console.log(
    JSON.stringify(extra),
    r.status,
    'libro:',
    j.ledger.name,
    j.ledger.currency,
    '| asientos',
    j.entries.length,
    'de',
    j.totalEntries,
    est,
    '| orden cronológico',
    orden,
    '| débito',
    j.totalDebit,
    'crédito',
    j.totalCredit,
    '| campos',
    Object.keys(j.entries[0]).join(','),
  );
}
