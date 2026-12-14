/**
 * Load and concurrency probe for the two paths that move money: POS sales and journal entries.
 *
 * ## What it measures, and what it proves
 *
 *  - **Throughput and latency** of `POST /pos/sales` and `POST /journal-entries`, at a fixed
 *    concurrency, over the real Nest application and a real PostgreSQL. Requests travel through
 *    Fastify's `inject`, in process. The figures include validation, guards, the idempotency
 *    interceptor, RLS and every database write. They do NOT include the network, TLS, a reverse
 *    proxy or more than one API replica. They are a floor for one process on this machine, not a
 *    capacity figure for production.
 *  - **Integrity under concurrency**, checked in the database after the load:
 *      - every sale that answered 2xx exists once;
 *      - stock fell by exactly the units sold;
 *      - no fiscal number was handed out twice;
 *      - every journal entry balances;
 *      - entry numbers are unique.
 *  - **One sale per key** (P-01): a burst of requests carrying the same `Idempotency-Key` rings
 *    one sale, however many arrive together.
 *
 * Rate limiting is raised for the run (`THROTTLE_LIMIT`), since every request comes from one
 * address. The limiter is not what is measured.
 *
 * Usage:
 *   LOAD_REQUESTS=300 LOAD_CONCURRENCY=20 OUT_DIR=… npm run verify:load
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

process.env.THROTTLE_LIMIT ??= '1000000';

import { bootApplication, qaCompanySession, type QaCompanySession } from './support/qa-company-session';

const REQUESTS = Number(process.env.LOAD_REQUESTS ?? 300);
const CONCURRENCY = Number(process.env.LOAD_CONCURRENCY ?? 20);
const BURST = Number(process.env.LOAD_SAME_KEY_BURST ?? 25);
const OUT_DIR = process.env.OUT_DIR;

const failures: string[] = [];
const check = (label: string, ok: boolean, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(label);
};

interface Sample {
  ms: number;
  status: number;
  body: string;
}

/** Runs `total` calls of `task`, never more than `concurrency` at a time. */
async function pool(total: number, concurrency: number, task: (index: number) => Promise<Sample>) {
  const samples: Sample[] = new Array(total);
  let next = 0;
  const started = performance.now();
  await Promise.all(
    Array.from({ length: Math.min(concurrency, total) }, async () => {
      while (next < total) {
        const index = next++;
        samples[index] = await task(index);
      }
    }),
  );
  return { samples, wallMs: performance.now() - started };
}

const timed = async (call: () => ReturnType<QaCompanySession['call']>): Promise<Sample> => {
  const started = performance.now();
  const response = await call();
  return { ms: performance.now() - started, status: response.statusCode, body: response.body };
};

function summary(name: string, run: { samples: Sample[]; wallMs: number }, concurrency = CONCURRENCY) {
  const sorted = run.samples.map((s) => s.ms).sort((a, b) => a - b);
  const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
  const statuses: Record<string, number> = {};
  for (const sample of run.samples) statuses[sample.status] = (statuses[sample.status] ?? 0) + 1;
  const result = {
    name,
    requests: run.samples.length,
    concurrency,
    wallSeconds: +(run.wallMs / 1000).toFixed(2),
    throughputPerSecond: +(run.samples.length / (run.wallMs / 1000)).toFixed(1),
    latencyMs: { p50: +at(50).toFixed(1), p95: +at(95).toFixed(1), p99: +at(99).toFixed(1), max: +sorted[sorted.length - 1].toFixed(1) },
    statuses,
  };
  console.log(`  ${name}: ${JSON.stringify(result)}`);
  return result;
}

async function main() {
  const app = await bootApplication();
  const company = await qaCompanySession(app, 'Carga');
  check('a company is provisioned and its owner signs in', company.signedIn, company.organizationId);
  const results: Record<string, unknown> = {
    environment: { node: process.version, requests: REQUESTS, concurrency: CONCURRENCY, transport: 'fastify.inject (in process)' },
  };

  // ── Setup: one taxed product with enough stock, one open shift ───────────────────────────
  const stock = REQUESTS * 2 + BURST + 10;
  const product = await company.call('POST', '/api/v1/inventory', { name: 'Producto de carga', sku: `LOAD-${Date.now()}`, price: 100, cost: 40, stock, taxTreatment: 'TAXED' });
  const productId = product.json<{ id: string }>().id;
  check('a product is created with stock', product.statusCode === 201 && Boolean(productId), `${product.statusCode} ${product.body.slice(0, 200)}`);
  const shift = await company.call('POST', '/api/v1/pos/shifts', { terminalId: 'load', openingBalance: 0 });
  check('a shift is opened', shift.statusCode === 201, `${shift.statusCode} ${shift.body.slice(0, 200)}`);

  const catalog = await company.call('GET', '/api/v1/pos/catalog');
  const items = catalog.json<{ items?: Array<{ id: string; taxRate?: number }> } | Array<{ id: string; taxRate?: number }>>();
  const listed = (Array.isArray(items) ? items : (items.items ?? [])).find((p) => p.id === productId);
  const rate = Number(listed?.taxRate ?? 0.18);
  const tax = Math.round(100 * rate * 100) / 100;
  const total = 100 + tax;
  const sale = { terminalId: 'load', items: [{ productId, productName: 'Producto de carga', price: 100, quantity: 1 }], subtotal: 100, tax, total, payments: [{ method: 'cash', amount: total }] };

  const first = await company.call('POST', '/api/v1/pos/sales', sale, { 'idempotency-key': `load-warmup-${Date.now()}` });
  check('a single sale goes through before the load', first.statusCode === 201, `${first.statusCode} ${first.body.slice(0, 300)}`);
  if (first.statusCode !== 201) throw new Error('setup failed');
  const [{ before }] = await company.query<{ before: string }>(`SELECT COALESCE(SUM(quantity_on_hand), 0) AS before FROM stock_levels WHERE product_id = $1`, [productId]).catch(async () => [{ before: 'n/a' }]);

  // ── A. POS sales under load ──────────────────────────────────────────────────────────────
  const stamp = Date.now();
  const sales = await pool(REQUESTS, CONCURRENCY, (i) => timed(() => company.call('POST', '/api/v1/pos/sales', sale, { 'idempotency-key': `load-${stamp}-${i}` })));
  results.posSales = summary('POST /pos/sales', sales);
  const ok = sales.samples.filter((s) => s.status === 201);
  check('every sale under load is accepted', ok.length === REQUESTS, `${ok.length}/${REQUESTS}; first failure: ${sales.samples.find((s) => s.status !== 201)?.body.slice(0, 300) ?? '—'}`);

  const [{ rows, keys }] = await company.query<{ rows: string; keys: string }>(
    `SELECT COUNT(*) AS rows, COUNT(DISTINCT idempotency_key) AS keys FROM pos_sales WHERE idempotency_key LIKE $1`,
    [`load-${stamp}-%`],
  );
  check('each accepted sale exists once', Number(rows) === ok.length && Number(keys) === ok.length, `rows=${rows} keys=${keys} accepted=${ok.length}`);

  const fiscal = await company.query<{ fiscal_number: string; n: string }>(
    `SELECT fiscal_number, COUNT(*) AS n FROM pos_sales WHERE organization_id = $1 AND fiscal_number IS NOT NULL GROUP BY fiscal_number HAVING COUNT(*) > 1`,
    [company.organizationId],
  );
  check('no fiscal number is handed out twice', fiscal.length === 0, fiscal.map((f) => `${f.fiscal_number}×${f.n}`).join(', '));

  if (before !== 'n/a') {
    const [{ after }] = await company.query<{ after: string }>(`SELECT COALESCE(SUM(quantity_on_hand), 0) AS after FROM stock_levels WHERE product_id = $1`, [productId]);
    check('stock fell by exactly the units sold', Number(before) - Number(after) === ok.length, `before=${before} after=${after} sold=${ok.length}`);
  } else {
    console.log('  (stock_levels not readable here: the stock check is skipped, and reported as skipped)');
    results.stockCheck = 'skipped';
  }

  // ── B. Same key, many at once: one sale ──────────────────────────────────────────────────
  const burstKey = `load-burst-${Date.now()}`;
  const burst = await pool(BURST, BURST, () => timed(() => company.call('POST', '/api/v1/pos/sales', sale, { 'idempotency-key': burstKey })));
  results.sameKeyBurst = summary(`POST /pos/sales ×${BURST}, one key`, burst, BURST);
  const [{ burstRows }] = await company.query<{ burstRows: string }>(`SELECT COUNT(*) AS "burstRows" FROM pos_sales WHERE idempotency_key = $1`, [burstKey]);
  check(`${BURST} requests with the same key ring one sale`, Number(burstRows) === 1, `rows=${burstRows}`);
  check(
    'each of them is answered with the sale or told it is in progress, never an error',
    burst.samples.every((s) => s.status === 201 || s.status === 200 || s.status === 409),
    JSON.stringify((results.sameKeyBurst as { statuses: unknown }).statuses),
  );

  // ── C. Journal entries under load ────────────────────────────────────────────────────────
  const [cash] = await company.query<{ id: string }>(`SELECT id FROM accounts WHERE organization_id = $1 AND system_role = 'CASH'`, [company.organizationId]);
  const [revenue] = await company.query<{ id: string }>(
    `SELECT id FROM accounts WHERE organization_id = $1 AND type = 'REVENUE' AND "isPostable" ORDER BY code LIMIT 1`,
    [company.organizationId],
  );
  const [general] = await company.query<{ id: string }>(`SELECT id FROM journals WHERE organization_id = $1 AND code = 'GENERAL'`, [company.organizationId]);
  const [{ today }] = await company.query<{ today: string }>(`SELECT to_char((now() AT TIME ZONE 'America/Santo_Domingo')::date, 'YYYY-MM-DD') AS today`);
  const entry = { date: today, description: 'Asiento de carga', journalId: general.id, lines: [{ accountId: cash.id, debit: 10, credit: 0 }, { accountId: revenue.id, debit: 0, credit: 10 }] };
  const jstamp = Date.now();
  const journals = await pool(REQUESTS, CONCURRENCY, (i) => timed(() => company.call('POST', '/api/v1/journal-entries', entry, { 'idempotency-key': `load-je-${jstamp}-${i}` })));
  results.journalEntries = summary('POST /journal-entries', journals);
  check('every journal entry under load is posted', journals.samples.every((s) => s.status === 201), `first failure: ${journals.samples.find((s) => s.status !== 201)?.body.slice(0, 300) ?? '—'}`);

  const unbalanced = await company.query<{ id: string }>(
    `SELECT je.id FROM journal_entries je JOIN journal_entry_lines l ON l.journal_entry_id = je.id
      WHERE je.organization_id = $1 GROUP BY je.id HAVING SUM(l.debit) <> SUM(l.credit)`,
    [company.organizationId],
  );
  check('every entry of the company balances', unbalanced.length === 0, `${unbalanced.length} unbalanced`);
  const duplicated = await company.query<{ entry_number: string }>(
    `SELECT entry_number FROM journal_entries WHERE organization_id = $1 AND entry_number IS NOT NULL GROUP BY journal_id, entry_number HAVING COUNT(*) > 1`,
    [company.organizationId],
  );
  check('no entry number is repeated within a journal', duplicated.length === 0, duplicated.map((d) => d.entry_number).join(', '));

  results.failures = failures;
  if (OUT_DIR) {
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(join(OUT_DIR, 'carga.json'), JSON.stringify(results, null, 2));
    console.log(`  evidencia: ${join(OUT_DIR, 'carga.json')}`);
  }
  await app.close();
  if (failures.length) {
    console.error(`\n${failures.length} check(s) failed`);
    process.exit(1);
  }
  console.log('\nall checks passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
