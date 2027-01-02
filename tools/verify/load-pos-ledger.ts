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
 *  - **Several tills at once**: `LOAD_TERMINALS` shifts ring sales in parallel. Each shift's
 *    running totals must equal the sales recorded on it, no fiscal number may be shared between
 *    tills, and simultaneous openings of one till leave a single open shift.
 *  - **A crash between the commit and the record of completion** (P-01), simulated on the
 *    idempotency record: the retry of a sale and of a journal entry gets what the first attempt
 *    produced, and produces nothing new.
 *  - **One sale per key** (P-01): a burst of requests carrying the same `Idempotency-Key` rings
 *    one sale, however many arrive together.
 *  - **Every document that moves goods, at once** (R-15): sales, invoices, credit notes and returns of
 *    the same two products, in either order. All go through, and PostgreSQL reports no deadlock.
 *  - **What a sale costs** (R-15): processor time and statements to the database, each with a limit,
 *    with the scheduled jobs stopped meanwhile.
 *
 * Rate limiting is raised for the run (`THROTTLE_LIMIT`), since every request comes from one
 * address. The limiter is not what is measured.
 *
 * Usage:
 *   LOAD_REQUESTS=300 LOAD_CONCURRENCY=20 LOAD_TERMINALS=4 OUT_DIR=… npm run verify:load
 *   LOAD_MAX_CPU_MS and LOAD_MAX_QUERIES are the limits per sale.
 *
 * For what several instances sell together, over HTTP: `npm run measure:pos-capacity`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

import { SchedulerRegistry } from '@nestjs/schedule';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Client } from 'pg';
// First, and for its effect: it says where the authority is before anything reads it.
import { sellingCompany } from './support/selling-company';
import { runProbe, type ProbeRun } from './support/probe-run';
import { bootApplication, type QaCompanySession } from './support/qa-company-session';

const REQUESTS = Number(process.env.LOAD_REQUESTS ?? 300);
const CONCURRENCY = Number(process.env.LOAD_CONCURRENCY ?? 20);
const BURST = Number(process.env.LOAD_SAME_KEY_BURST ?? 25);
const TERMINALS = Number(process.env.LOAD_TERMINALS ?? 4);
const OUT_DIR = process.env.OUT_DIR;
/**
 * What a sale may cost, whatever the machine is doing: the figures per second depend on it, these do not.
 * Between two audits a till fell from 7.5 sales per second to 4.7, and nothing said so (R-15). The
 * processor's has room for a slower machine; the queries' has little, since they are the same everywhere.
 */
const MAX_CPU_MS_PER_SALE = Number(process.env.LOAD_MAX_CPU_MS ?? 250);
const MAX_QUERIES_PER_SALE = Number(process.env.LOAD_MAX_QUERIES ?? 115);

/** Every statement this process sends to the database. */
let queries = 0;
const send = Client.prototype.query as (...args: unknown[]) => unknown;
Client.prototype.query = function (this: Client, ...args: unknown[]) {
  queries++;
  return send.apply(this, args);
} as never;

/**
 * Leaves the sales alone with the database while what they cost is counted. A scheduled job visits every
 * company: one that fell inside the measurement added its queries to the sales' (160 per sale, where a
 * sale makes 102). Those already running are waited for. Returns how to start them again.
 */
async function withoutScheduledJobs(app: NestFastifyApplication): Promise<() => void> {
  const jobs = [...app.get(SchedulerRegistry).getCronJobs().values()];
  for (const job of jobs) await job.stop();
  for (let seen = -1, waited = 0; seen !== queries && waited < 120; waited++) {
    seen = queries;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return () => jobs.forEach((job) => job.start());
}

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

/** How many accepted sales came back with the e-CF's security code to print (the seal waited for). */
const stamped = (samples: Sample[]) =>
  samples.filter((s) => {
    if (s.status !== 201) return false;
    try {
      return Boolean((JSON.parse(s.body) as { fiscalStamp?: { securityCode?: string | null } | null }).fiscalStamp?.securityCode);
    } catch {
      return false;
    }
  }).length;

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

async function main(run: ProbeRun): Promise<number> {
  const app = await bootApplication();
  const stock = REQUESTS * 3 + BURST + 10;
  const { company, productId, saleAt } = await sellingCompany(app, run, 'Carga', stock);
  check('a company is provisioned, its owner signs in and it has what it needs to sell', company.signedIn, company.organizationId);
  const results: Record<string, unknown> = {
    environment: { node: process.version, requests: REQUESTS, concurrency: CONCURRENCY, transport: 'fastify.inject (in process)' },
  };

  const shift = await company.call('POST', '/api/v1/pos/shifts', { terminalId: 'load', openingBalance: 0 });
  check('a shift is opened', shift.statusCode === 201, `${shift.statusCode} ${shift.body.slice(0, 200)}`);

  const sale = saleAt('load');
  const first = await company.call('POST', '/api/v1/pos/sales', sale, { 'idempotency-key': `load-warmup-${Date.now()}` });
  check('a single sale goes through before the load', first.statusCode === 201, `${first.statusCode} ${first.body.slice(0, 300)}`);
  if (first.statusCode !== 201) throw new Error('setup failed');
  const [{ before }] = await company.query<{ before: string }>(`SELECT COALESCE(SUM(quantity_on_hand), 0) AS before FROM stock_levels WHERE product_id = $1`, [productId]).catch(async () => [{ before: 'n/a' }]);

  // ── A. POS sales under load ──────────────────────────────────────────────────────────────
  const stamp = Date.now();
  const resumeScheduledJobs = await withoutScheduledJobs(app);
  const [cpuBefore, queriesBefore] = [process.cpuUsage(), queries];
  const sales = await pool(REQUESTS, CONCURRENCY, (i) => timed(() => company.call('POST', '/api/v1/pos/sales', sale, { 'idempotency-key': `load-${stamp}-${i}` })));
  const cpu = process.cpuUsage(cpuBefore);
  const perSale = { cpuMs: +((cpu.user + cpu.system) / 1000 / REQUESTS).toFixed(1), queries: +((queries - queriesBefore) / REQUESTS).toFixed(1) };
  resumeScheduledJobs();
  results.posSales = { ...summary('POST /pos/sales', sales), stampedTickets: stamped(sales.samples), perSale };
  check(`a sale costs at most ${MAX_CPU_MS_PER_SALE} ms of processor`, perSale.cpuMs <= MAX_CPU_MS_PER_SALE, `${perSale.cpuMs} ms`);
  check(`and at most ${MAX_QUERIES_PER_SALE} queries`, perSale.queries <= MAX_QUERIES_PER_SALE, String(perSale.queries));
  console.log(`  tickets with the security code: ${stamped(sales.samples)}/${sales.samples.length}`);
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
  const [{ numbered }] = await company.query<{ numbered: string }>(
    `SELECT COUNT(fiscal_number) AS numbered FROM pos_sales WHERE idempotency_key LIKE $1`,
    [`load-${stamp}-%`],
  );
  check('every accepted sale carries a fiscal number', Number(numbered) === ok.length, `numbered=${numbered} accepted=${ok.length}`);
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

  // ── D. Several terminals at once ─────────────────────────────────────────────────────────
  // Each till has its own shift, so the shift lock no longer serialises everything: the sales
  // now contend for the stock row, the fiscal sequence and the pool. Every till's drawer must
  // still add up to exactly what it rang, and no fiscal number may be shared between tills.
  const tstamp = Date.now();
  const terminals = Array.from({ length: TERMINALS }, (_, t) => `load-${tstamp}-t${t}`);

  // Two cashiers opening the same till at the same moment: one shift, never two.
  const race = await pool(5, 5, () => timed(() => company.call('POST', '/api/v1/pos/shifts', { terminalId: terminals[0], openingBalance: 0 })));
  const [{ open }] = await company.query<{ open: string }>(
    `SELECT COUNT(*) AS open FROM pos_shifts WHERE organization_id = $1 AND "terminalId" = $2 AND status = 'OPEN'`,
    [company.organizationId, terminals[0]],
  );
  check('5 simultaneous openings of one till leave one open shift', Number(open) === 1, `open=${open} statuses=${race.samples.map((s) => s.status).join(',')}`);
  for (const terminalId of terminals.slice(1)) {
    const opened = await company.call('POST', '/api/v1/pos/shifts', { terminalId, openingBalance: 0 });
    check(`a shift is opened on ${terminalId}`, opened.statusCode === 201, `${opened.statusCode} ${opened.body.slice(0, 200)}`);
  }

  const [{ beforeMulti }] = await company.query<{ beforeMulti: string }>(`SELECT COALESCE(SUM(quantity_on_hand), 0) AS "beforeMulti" FROM stock_levels WHERE product_id = $1`, [productId]).catch(async () => [{ beforeMulti: 'n/a' }]);
  const multi = await pool(REQUESTS, CONCURRENCY, (i) =>
    timed(() => company.call('POST', '/api/v1/pos/sales', { ...sale, terminalId: terminals[i % TERMINALS] }, { 'idempotency-key': `load-mt-${tstamp}-${i}` })),
  );
  results.multiTerminal = { terminals: TERMINALS, ...summary(`POST /pos/sales across ${TERMINALS} tills`, multi), stampedTickets: stamped(multi.samples) };
  console.log(`  tickets with the security code: ${stamped(multi.samples)}/${multi.samples.length}`);
  const multiOk = multi.samples.filter((s) => s.status === 201).length;
  check(`every sale across ${TERMINALS} tills is accepted`, multiOk === REQUESTS, `${multiOk}/${REQUESTS}; first failure: ${multi.samples.find((s) => s.status !== 201)?.body.slice(0, 300) ?? '—'}`);

  const drawers = await company.query<{ terminalId: string; salesCount: string; salesTotal: string; rung: string; rungTotal: string }>(
    `SELECT s."terminalId", s."salesCount", s."salesTotal", COUNT(p.id) AS rung, COALESCE(SUM(p.total), 0) AS "rungTotal"
       FROM pos_shifts s LEFT JOIN pos_sales p ON p."shiftId" = s.id AND p.organization_id = s.organization_id
      WHERE s.organization_id = $1 AND s."terminalId" = ANY($2) AND s.status = 'OPEN'
      GROUP BY s.id`,
    [company.organizationId, terminals],
  );
  const perTill = Math.floor(REQUESTS / TERMINALS);
  check(
    'each till’s shift counts and totals exactly the sales rung on it',
    drawers.length === TERMINALS &&
      drawers.every((d) => Number(d.salesCount) === Number(d.rung) && Number(d.salesTotal).toFixed(2) === Number(d.rungTotal).toFixed(2)) &&
      drawers.reduce((n, d) => n + Number(d.rung), 0) === multiOk,
    drawers.map((d) => `${d.terminalId.slice(-2)}: ${d.salesCount}/${d.rung} ${d.salesTotal}/${d.rungTotal}`).join('; ') + ` (≈${perTill} each)`,
  );
  const sharedFiscal = await company.query<{ fiscal_number: string }>(
    `SELECT fiscal_number FROM pos_sales WHERE organization_id = $1 AND fiscal_number IS NOT NULL GROUP BY fiscal_number HAVING COUNT(*) > 1`,
    [company.organizationId],
  );
  const [{ multiNumbered }] = await company.query<{ multiNumbered: string }>(
    `SELECT COUNT(fiscal_number) AS "multiNumbered" FROM pos_sales WHERE idempotency_key LIKE $1`,
    [`load-mt-${tstamp}-%`],
  );
  check('every sale across tills carries a fiscal number', Number(multiNumbered) === multiOk, `numbered=${multiNumbered} accepted=${multiOk}`);
  check('no fiscal number is shared between tills', sharedFiscal.length === 0, sharedFiscal.map((f) => f.fiscal_number).join(', '));
  if (beforeMulti !== 'n/a') {
    const [{ afterMulti }] = await company.query<{ afterMulti: string }>(`SELECT COALESCE(SUM(quantity_on_hand), 0) AS "afterMulti" FROM stock_levels WHERE product_id = $1`, [productId]);
    check('stock fell by exactly the units sold across tills', Number(beforeMulti) - Number(afterMulti) === multiOk, `before=${beforeMulti} after=${afterMulti} sold=${multiOk}`);
  }

  // ── B2. Everything that moves the same goods, at once, in either order ───────────────────
  // Each document holds what it has already taken while it waits for the rest: goods, fiscal numbers,
  // journals. Taken in different orders by different documents, two of them wait for each other for ever,
  // and PostgreSQL ends one of the two: a sale lost at the till.
  const deadlocks = async () => Number((await company.query<{ deadlocks: string }>(`SELECT deadlocks FROM pg_stat_database WHERE datname = current_database()`))[0].deadlocks);
  const deadlocksBefore = await deadlocks();
  const otherProduct = await company.call('POST', '/api/v1/inventory', { name: 'Otro producto', sku: `LOAD-B-${Date.now()}`, price: 100, cost: 40, stock: REQUESTS + 100, taxTreatment: 'TAXED' });
  const buyer = await company.call('POST', '/api/v1/customers', { companyName: 'Cliente de carga', country: 'DO' });
  const either = <T>(i: number, items: T[]): T[] => (Math.floor(i / KINDS) % 2 === 0 ? items : [...items].reverse());
  const KINDS = 4;
  const pair = [sale.items[0], { ...sale.items[0], productId: otherProduct.json<{ id: string }>().id, productName: 'Otro producto' }];
  const today0 = (await company.query<{ today: string }>(`SELECT to_char((now() AT TIME ZONE 'America/Santo_Domingo')::date, 'YYYY-MM-DD') AS today`))[0].today;
  const ring = (i: number, key: string) =>
    company.call(
      'POST',
      '/api/v1/pos/sales',
      { ...sale, terminalId: terminals[i % TERMINALS], items: either(i, pair), subtotal: 200, tax: sale.tax * 2, total: sale.total * 2, payments: [{ method: 'cash', amount: sale.total * 2 }] },
      { 'idempotency-key': key },
    );
  const invoice = (i: number, key: string) =>
    company.call(
      'POST',
      '/api/v1/invoices',
      { customerId: buyer.json<{ id: string }>().id, issueDate: today0, dueDate: today0, fiscalDocumentType: 'E32', lineItems: either(i, pair).map((item) => ({ productId: item.productId, description: item.productName, quantity: 1, unitPrice: 100 })) },
      { 'idempotency-key': key },
    );
  // Something to give back, made one by one.
  const given: Array<{ sale: string; invoice: string }> = [];
  for (let n = 0; n < 20; n++) {
    const [rung, issued] = [await ring(n * KINDS, `load-given-s-${tstamp}-${n}`), await invoice(n * KINDS, `load-given-i-${tstamp}-${n}`)];
    if (rung.statusCode !== 201 || issued.statusCode !== 201) throw new Error(`Nothing to give back: ${buyer.statusCode} ${rung.statusCode} ${issued.statusCode} ${issued.body.slice(0, 600)} ${buyer.body.slice(0, 300)}`);
    given.push({ sale: rung.json<{ id: string }>().id, invoice: issued.json<{ id: string }>().id });
  }
  const mixed = await pool(given.length * KINDS, CONCURRENCY, (i) => {
    const [kind, back, key] = [i % KINDS, given[Math.floor(i / KINDS)], `load-mixed-${tstamp}-${i}`];
    if (kind === 0) return timed(() => ring(i, key));
    if (kind === 1) return timed(() => invoice(i, key));
    if (kind === 2) return timed(() => company.call('POST', `/api/v1/invoices/${back.invoice}/credit-note`, { reason: 'Devolución de la carga' }, { 'idempotency-key': key }));
    return timed(() => company.call('POST', `/api/v1/pos/sales/${back.sale}/returns`, { terminalId: terminals[i % TERMINALS], lines: either(i, [0, 1]).map((lineIndex) => ({ lineIndex, quantity: 1 })), refundMethod: 'cash', reason: 'Devolución de la carga' }, { 'idempotency-key': key }));
  });
  results.mixedDocuments = summary('sales, invoices, credit notes and returns of the same two products', mixed);
  check(
    'documents that move the same goods in any order never lose one another',
    mixed.samples.every((s) => s.status === 201),
    `${JSON.stringify((results.mixedDocuments as { statuses: unknown }).statuses)} ${mixed.samples.find((s) => s.status !== 201)?.body.slice(0, 300) ?? ''}`,
  );
  // PostgreSQL adds a backend's count to the total a moment after it goes idle.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const deadlocked = (await deadlocks()) - deadlocksBefore;
  check('and PostgreSQL ends none of them for waiting on each other', deadlocked === 0, `${deadlocked} deadlocks`);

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

  // ── E. A crash between the commit and the record of completion (P-01) ────────────────────
  // Simulated on the database: the effect committed, the idempotency record was left «in
  // progress» and is now older than any request. A retry with the same key and body must answer
  // with what the first attempt produced, and produce nothing new.
  const ageClaim = (key: string) =>
    company.query(
      `UPDATE idempotency_records SET status = 'in_progress', response_status = NULL, response_body = NULL, completed_at = NULL,
              created_at = now() - interval '10 minutes'
        WHERE organization_id = $1 AND key = $2`,
      [company.organizationId, key],
    );
  const crashKeySale = `load-crash-sale-${Date.now()}`;
  const firstSale = await company.call('POST', '/api/v1/pos/sales', sale, { 'idempotency-key': crashKeySale });
  await ageClaim(crashKeySale);
  const retriedSale = await company.call('POST', '/api/v1/pos/sales', sale, { 'idempotency-key': crashKeySale });
  const [{ crashSales }] = await company.query<{ crashSales: string }>(`SELECT COUNT(*) AS "crashSales" FROM pos_sales WHERE idempotency_key = $1`, [crashKeySale]);
  check(
    'after a crash, the till\'s retry gets the sale it rang, and rings no other',
    firstSale.statusCode === 201 && retriedSale.statusCode < 300 && retriedSale.json<{ id: string }>().id === firstSale.json<{ id: string }>().id && Number(crashSales) === 1,
    `first=${firstSale.statusCode} retry=${retriedSale.statusCode} rows=${crashSales}`,
  );

  const crashKeyEntry = `load-crash-entry-${Date.now()}`;
  const firstEntry = await company.call('POST', '/api/v1/journal-entries', entry, { 'idempotency-key': crashKeyEntry });
  await ageClaim(crashKeyEntry);
  const retriedEntry = await company.call('POST', '/api/v1/journal-entries', entry, { 'idempotency-key': crashKeyEntry });
  const [{ crashEntries }] = await company.query<{ crashEntries: string }>(
    `SELECT COUNT(*) AS "crashEntries" FROM journal_entries WHERE organization_id = $1 AND idempotency_key = $2`,
    [company.organizationId, `http:${crashKeyEntry}`],
  );
  check(
    'after a crash, a journal entry\'s retry gets the entry it posted, and posts no other',
    firstEntry.statusCode === 201 && retriedEntry.statusCode < 300 && retriedEntry.json<{ id: string }>().id === firstEntry.json<{ id: string }>().id && Number(crashEntries) === 1,
    `first=${firstEntry.statusCode} retry=${retriedEntry.statusCode} rows=${crashEntries} ${retriedEntry.body.slice(0, 200)}`,
  );
  results.crashRecovery = { posSale: retriedSale.statusCode, journalEntry: retriedEntry.statusCode };

  results.failures = failures;
  if (OUT_DIR) {
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(join(OUT_DIR, 'carga.json'), JSON.stringify(results, null, 2));
    console.log(`  evidencia: ${join(OUT_DIR, 'carga.json')}`);
  }
  await app.close();
  if (failures.length) {
    console.error(`\n${failures.length} check(s) failed`);
    return 1;
  }
  console.log('\nall checks passed');
  return 0;
}

void runProbe('verify:load', main);
