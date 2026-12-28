import { DIR, persona } from './api.mjs';
import { readFileSync } from 'node:fs';
const o = await persona('Conta33', 'owner');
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
  JSON.stringify(h.json).slice(0, 300),
);
