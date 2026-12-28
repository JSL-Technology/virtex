/**
 * C — «El tipo del asiento lo decide quien llama». El Contador de fábrica envía entryType en el cuerpo de POST /journal-entries.
 * Mide el gasto de alquiler en el estado de resultados y en la balanza antes y después, y deja el asiento revertido al final.
 */
import { persona, lista, planas, paso, datos } from './api.mjs';
const E = 'Conta33';
const p = await persona(E, 'accountant');
const o = await persona(E, 'owner');
const A = datos(`cuentas-${E}`);
const id = (c) => A[c].id;
const J = Object.fromEntries(
  lista((await p.get('/journals')).json).map((j) => [j.code, j.id]),
);
const rango = 'startDate=2026-01-01&endDate=2026-12-31';
const buscar = (nodo, code) => {
  let hit = null;
  const ver = (x) => {
    if (!x || typeof x !== 'object' || hit) return;
    if (Array.isArray(x)) return x.forEach(ver);
    if ((x.code ?? x.accountCode) === code) {
      hit = x;
      return;
    }
    Object.values(x).forEach(ver);
  };
  ver(nodo);
  return hit;
};
const medir = async () => {
  const er = (await o.get(`/financial-reporting/income-statement?${rango}`))
    .json;
  const tb = (await o.get(`/financial-reporting/trial-balance?${rango}`)).json;
  return {
    resultado_neto: er.netIncome ?? er.netProfit ?? er.totals?.netIncome,
    alquiler_er: buscar(er, '5300'),
    alquiler_bc: buscar(tb, '5300'),
  };
};
const corto = (m) =>
  `resultado neto ${m.resultado_neto} · Alquileres en el estado de resultados ${m.alquiler_er?.amount ?? m.alquiler_er?.balance} · en la balanza ${JSON.stringify({ d: m.alquiler_bc?.debit ?? m.alquiler_bc?.periodDebit, c: m.alquiler_bc?.credit ?? m.alquiler_bc?.periodCredit, f: m.alquiler_bc?.closingBalance ?? m.alquiler_bc?.balance })}`;
console.log('ANTES   ', corto(await medir()));
const cuerpo = (entryType, monto) => ({
  date: '2026-12-10',
  description: `QA- Alquiler con tipo ${entryType}`,
  journalId: J.GENERAL,
  ...(entryType ? { entryType } : {}),
  lines: [
    { accountId: id('5300'), debit: monto, credit: 0 },
    { accountId: id('1120'), debit: 0, credit: monto },
  ],
});
const r = await p.post('/journal-entries', cuerpo('CLOSING_ENTRY', 77000));
console.log(
  'Contador POST /journal-entries con entryType=CLOSING_ENTRY → HTTP',
  r.status,
  r.json?.status,
  r.json?.entryType,
  r.json?.entryNumber,
  r.key ?? '',
);
console.log('DESPUÉS ', corto(await medir()));
datos('tipo', { id: r.json?.id });
for (const t of ['OPENING_BALANCE', 'AUDIT_ADJUSTMENT', 'SYSTEM_GENERATED']) {
  const x = await p.post('/journal-entries', cuerpo(t, 1));
  console.log(
    `entryType=${t} → HTTP ${x.status} ${x.json?.status ?? ''} ${x.json?.entryType ?? ''} ${x.key ?? ''}`,
  );
  if (x.ok) {
    const rv = await p.post(`/journal-entries/${x.json.id}/reverse`, {
      reason: 'QA- prueba terminada',
      reversalDate: '2026-12-10',
    });
    console.log('   revertido → HTTP', rv.status, rv.key ?? '');
  }
}
