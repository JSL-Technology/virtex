/** C — cuadre independiente: cada estado que devuelve la API contra una suma directa del diario en la base de datos (solo lectura). */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { persona, lista, datos, empresas } from './contabilidad/api.mjs';
const SQL = fileURLToPath(new URL('./contabilidad/sql.sh', import.meta.url));
const E = process.argv[2] ?? 'Conta33';
const o = await persona(E, 'owner');
const org = empresas[E].organizationId;
const Y = process.argv[3] ?? '2026';
const sql = (q) =>
  execFileSync(SQL, ['-t', '-A', '-F', '|', '-c', q], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split('|'));
const g = async (u) => {
  const r = await o.get(u);
  if (!r.ok) console.log('  ', u, '→ HTTP', r.status, r.key);
  return r.json;
};
const ledger = sql(
  `SELECT id FROM ledgers WHERE organization_id='${org}' AND is_default`,
)[0][0];
const cents = (x) => Math.round(Number(x ?? 0) * 100);
const fmt = (c) =>
  (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2 });
const base = `FROM journal_entries e JOIN journal_entry_lines l ON l.journal_entry_id=e.id JOIN journal_entry_line_valuations v ON v.journal_entry_line_id=l.id AND v.ledger_id='${ledger}' JOIN accounts a ON a.id=l.account_id WHERE e.organization_id='${org}' AND e.status IN ('Posted','Modified')`;
const ok = (l, a, b, extra = '') =>
  console.log(
    `${a === b ? 'cuadra ' : 'DIFIERE'} ${l}: API ${fmt(a)} · base ${fmt(b)}${a === b ? '' : ` · diferencia ${fmt(a - b)}`}${extra}`,
  );
console.log(
  'estados de asientos:',
  sql(
    `SELECT status, "entryType", count(*) FROM journal_entries WHERE organization_id='${org}' GROUP BY 1,2 ORDER BY 1,2`,
  )
    .map((r) => r.join(' '))
    .join(' | '),
);
const desc = sql(
  `SELECT count(*) FROM (SELECT e.id, v.ledger_id, sum(v.debit)-sum(v.credit) d FROM journal_entries e JOIN journal_entry_lines l ON l.journal_entry_id=e.id JOIN journal_entry_line_valuations v ON v.journal_entry_line_id=l.id WHERE e.organization_id='${org}' GROUP BY 1,2 HAVING sum(v.debit)<>sum(v.credit)) t`,
)[0][0];
console.log('asientos descuadrados en la base:', desc);
const f = `e.date BETWEEN '${Y}-01-01' AND '${Y}-12-31'`;
const h = `e.date <= '${Y}-12-31'`;
const tb = await g(
  `/financial-reporting/trial-balance?startDate=${Y}-01-01&endDate=${Y}-12-31`,
);
const rows = tb.rows ?? tb.lines ?? tb.accounts ?? lista(tb);
const saldo = Object.fromEntries(
  sql(
    `SELECT a.code, sum(v.debit)-sum(v.credit) ${base} AND ${h} GROUP BY 1`,
  ).map(([c, s]) => [c, cents(s)]),
);
let malas = 0;
for (const r of rows) {
  const c = r.code ?? r.accountCode ?? r.account?.code;
  const fin =
    r.closingBalance ??
    r.endingBalance ??
    r.closing ??
    (cents(r.closingDebit) - cents(r.closingCredit)) / 100;
  if (cents(fin) !== (saldo[c] ?? 0)) {
    malas += 1;
    console.log('   balanza', c, 'API', fin, 'base', fmt(saldo[c] ?? 0));
  }
}
console.log(`balanza: ${rows.length} cuentas, ${malas} distintas de la base`);
const porTipo = (cond, extra = '') =>
  Object.fromEntries(
    sql(
      `SELECT a.type, sum(v.debit)-sum(v.credit) ${base} AND ${cond} ${extra} GROUP BY 1`,
    ).map(([t, s]) => [t, cents(s)]),
  );
const t = porTipo(h);
const bg = await g(`/financial-reporting/balance-sheet?asOfDate=${Y}-12-31`);
ok('activo', cents(bg.assets.total), t.ASSET ?? 0);
ok('pasivo', cents(bg.liabilities.total), -(t.LIABILITY ?? 0));
const p = porTipo(f, `AND e."entryType"<>'CLOSING_ENTRY'`);
const q = porTipo(f);
const er = await g(
  `/financial-reporting/income-statement?startDate=${Y}-01-01&endDate=${Y}-12-31`,
);
const neto = (x) => -((x.REVENUE ?? 0) + (x.EXPENSE ?? 0));
ok('resultado (estado de resultados)', cents(er.netIncome), neto(p));
ok('resultado con TODOS los asientos del año', cents(er.netIncome), neto(q));
console.log(
  'resultado del ejercicio en el balance:',
  fmt(cents(bg.equity.unclosedResult)),
);
/** El mayor presenta cada cuenta con el signo de su naturaleza: un pasivo que se debe sale en positivo. */
const naturaleza = { 1: 1, 2: -1 };
for (const c of ['1110', '1120', '1130', '2110']) {
  const id = datos(`cuentas-${E}`)[c]?.id;
  const gl = await g(
    `/accounting/ledgers/general-ledger?accountId=${id}&startDate=${Y}-01-01&endDate=${Y}-12-31`,
  );
  if (gl)
    ok(
      `mayor ${c}`,
      cents(gl.closingBalance ?? gl.finalBalance),
      naturaleza[c[0]] * (saldo[c] ?? 0) || 0,
      gl.hasMore
        ? ` · la respuesta trae ${gl.lines.length} de ${gl.totalLines} líneas`
        : '',
    );
}
const fe = await g(
  `/financial-reporting/cash-flow-statement?startDate=${Y}-01-01&endDate=${Y}-12-31`,
);
const caja = sql(
  `SELECT sum(v.debit)-sum(v.credit) ${base} AND ${f} AND a.system_role IN ('CASH','BANK')`,
)[0]?.[0];
console.log(
  'variación de caja y bancos en la base',
  fmt(cents(caja)),
  '· API',
  JSON.stringify({
    neto: fe.netChange ?? fe.netCashChange ?? fe.change,
    inicio: fe.openingCash ?? fe.cashAtBeginning,
    fin: fe.closingCash ?? fe.cashAtEnd,
    sin: fe.unexplained ?? fe.unexplainedDifference,
  }),
);
const cxc = sql(
  `SELECT sum(balance) FROM invoices WHERE organization_id='${org}' AND status::text NOT ILIKE 'draft' AND status::text NOT ILIKE 'void'`,
)[0];
console.log(
  'facturas de clientes pendientes según documentos:',
  cxc?.[0] || 'ninguna',
);
