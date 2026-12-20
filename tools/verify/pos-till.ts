/**
 * Executable proof that the till sells only with the receipt the market requires, that cashing up
 * reaches the books, and that a discount is granted by whom the company says and posted where it
 * belongs (audit 2026-11-07, INV-02, INV-03 and INV-04), over the real HTTP API of a freshly
 * provisioned Dominican QA company. Run it as `virtex_app` too: every write meets row-level security.
 *
 * ## What this exists to stop from happening again
 *
 *  - INV-02: in the Dominican Republic every sale carries a fiscal receipt (Decreto 254-06, art. 1;
 *    Norma General 06-2018), yet a till with no range in force completed the sale with a commercial
 *    ticket and no comprobante. Now the till says so before the first charge (`GET /pos/context`),
 *    the server refuses the sale with nothing persisted — no sale, no stock moved, no entry — and
 *    once a range is registered the same sale is numbered and posted.
 *  - INV-03: cashing up computed the difference and posted nothing, so the cash account kept money
 *    the drawer did not have. Now the close posts it against «Faltantes y Sobrantes de Caja» (5160)
 *    in the same transaction, a shortage and an overage each to its side, a balanced drawer nothing;
 *    above the company's threshold a cashier is refused and a supervisor closes it.
 *  - INV-04: the till took no discount at all. Now a line carries one, priced net of it; a cashier
 *    grants up to the company's limit (none, by default) and a supervisor any; the sale posts the
 *    revenue gross and the discount to «Descuentos sobre ventas» (4300); a return gives back the
 *    goods less their share of the discount, and the shift's report counts the discounted sales.
 *
 * Doc 15, V6 (store devices): the company sets how its scales lay out their labels and each weighed
 * item's PLU; the till reads both from the catalogue and the context, and rings a weight to the
 * gram; a drawer opened with no sale is recorded on the shift — by a supervisor, never by a
 * cashier — before it opens, and the record cannot be retouched.
 *
 * The float a shift opens with is not posted, by design: it is money already in the same cash
 * account, and a float brought from the bank is a treasury transfer between the company's own
 * accounts (`POST /treasury/bank-transfers`).
 */
import { bootApplication, qaCompanySession, qaMemberSession } from './support/qa-company-session';

const failures: string[] = [];
const check = (label: string, ok: boolean, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(label);
};

let sequence = 0;
const freshKey = () => ({ 'idempotency-key': `qa-caja-${Date.now()}-${sequence++}` });

interface Refusal {
  messageKey?: string;
  params?: Record<string, unknown>;
}
interface FiscalReceipt {
  required: boolean;
  types: string[];
  blocker: 'issuer_tax_id' | 'fiscal_attributes' | 'no_range' | null;
  missingFields?: string[];
}
interface Shift {
  id: string;
  status: string;
  expectedBalance?: number | string | null;
  closingVariance?: number | string | null;
  varianceJournalEntryId?: string | null;
}
interface Sale {
  id: string;
  fiscalNumber: string | null;
  fiscalDocumentType: string | null;
  journalEntryId: string | null;
  costJournalEntryId: string | null;
}

async function main(): Promise<void> {
  const app = await bootApplication();
  // A company that signed up before the income type was asked (audit 2026-12-13, F-06): every
  // Dominican company provisioned before it is in this state until its owner answers it.
  const company = await qaCompanySession(app, 'Caja', 'pro', 'DO', { fiscalProfile: {} });
  check('a Dominican company is provisioned and its owner signs in', company.signedIn, company.organizationId);
  const { call } = company;
  const terminal = `qa-caja-${Date.now()}`;

  // ── The company's cash-up settings, as provisioned ─────────────────────────────────────────────
  const settings = await call('GET', '/api/v1/organizations/settings/pos');
  const settingsView = settings.json<{ accounts: Record<string, { code: string } | null>; fields: Record<string, unknown> }>();
  check(
    'a new company opens with «Faltantes y Sobrantes de Caja» as its cash over and short account, and no threshold',
    settings.statusCode === 200 &&
      settingsView.accounts['defaultCashOverShortAccountId']?.code === '5160' &&
      settingsView.fields['posCashVarianceApprovalThreshold'] === null,
    settings.statusCode === 200 ? JSON.stringify(settingsView.accounts['defaultCashOverShortAccountId']) : settings.body.slice(0, 300),
  );
  const [ledger] = await company.query<{ cash_id: string; cash_code: string; over_short_id: string }>(
    `SELECT s.default_cash_id AS cash_id, c.code AS cash_code, s.default_cash_over_short_account_id AS over_short_id
       FROM organization_settings s JOIN accounts c ON c.id = s.default_cash_id
      WHERE s.organization_id = $1`,
    [company.organizationId],
  );

  // ── A good with stock, and a shift ──────────────────────────────────────────────────────────────
  const product = await call('POST', '/api/v1/inventory', {
    name: 'QA Café molido 1 lb',
    sku: `QA-CAFE-${Date.now()}`,
    price: 100,
    cost: 60,
    stock: 10,
    kind: 'GOOD',
    taxTreatment: 'TAXED',
    taxRate: 0.18,
  });
  const productId = product.json<{ id: string }>().id;
  check('a taxed good is created holding 10 units', product.statusCode === 201 && Boolean(productId), product.statusCode !== 201 ? product.body.slice(0, 300) : productId);
  const stockOf = async () =>
    Number((await company.query<{ stock: string }>(`SELECT stock FROM products WHERE id = $1`, [productId]))[0]?.stock);

  const opened = await call('POST', '/api/v1/pos/shifts', { terminalId: terminal, openingBalance: 1000 });
  const shift = opened.json<Shift>();
  check('the owner opens a shift with a float of 1 000', opened.statusCode === 201 && shift.status === 'OPEN', opened.statusCode !== 201 ? opened.body.slice(0, 300) : shift.id);

  const sale = {
    terminalId: terminal,
    items: [{ productId, price: 100, quantity: 1 }],
    subtotal: 100,
    tax: 18,
    total: 118,
    payments: [{ method: 'cash', amount: 118 }],
  };
  const kept = async () => {
    const [row] = await company.query<{ sales: string; entries: string }>(
      `SELECT (SELECT count(*) FROM pos_sales WHERE organization_id = $1) AS sales,
              (SELECT count(*) FROM journal_entries WHERE organization_id = $1 AND idempotency_key LIKE 'pos-sale:%') AS entries`,
      [company.organizationId],
    );
    return { sales: Number(row.sales), entries: Number(row.entries), stock: await stockOf() };
  };

  // ── F-06 with INV-02: what every comprobante declares, unanswered, no sale ───────────────────────
  const unanswered = await call('GET', '/api/v1/pos/context');
  const receiptUnanswered = unanswered.json<{ fiscalReceipt?: FiscalReceipt }>().fiscalReceipt;
  check(
    'a company that has not answered its income type learns it before the first sale, by the field’s name',
    unanswered.statusCode === 200 &&
      receiptUnanswered?.blocker === 'fiscal_attributes' &&
      receiptUnanswered.missingFields?.join(',') === 'Tipo de ingreso',
    JSON.stringify(receiptUnanswered),
  );
  const refusedUnanswered = await call('POST', '/api/v1/pos/sales', sale, freshKey());
  const unansweredRefusal = refusedUnanswered.json<Refusal>();
  check(
    'its sale is refused in the till’s words, naming the field, and nothing of it is kept',
    refusedUnanswered.statusCode === 400 &&
      unansweredRefusal.messageKey === 'pos.fiscal_attributes_missing' &&
      unansweredRefusal.params?.['fields'] === 'Tipo de ingreso' &&
      JSON.stringify(await kept()) === JSON.stringify({ sales: 0, entries: 0, stock: 10 }),
    `HTTP ${refusedUnanswered.statusCode} ${refusedUnanswered.body.slice(0, 200)} ${JSON.stringify(await kept())}`,
  );
  const answered = await call('PATCH', '/api/v1/organizations/profile', { fiscalProfile: { tipoIngreso: '01' } });
  check(
    'the owner answers it in the company profile: 01, operations income',
    answered.statusCode === 200,
    answered.statusCode !== 200 ? answered.body.slice(0, 300) : '',
  );

  // ── INV-02: no range in force, no sale ──────────────────────────────────────────────────────────
  const before = await call('GET', '/api/v1/pos/context');
  const receiptBefore = before.json<{ fiscalReceipt?: FiscalReceipt }>().fiscalReceipt;
  check(
    'before its first sale the till learns that no receipt can be drawn, and why: no range in force for E32 or B02',
    before.statusCode === 200 &&
      receiptBefore?.required === true &&
      receiptBefore.blocker === 'no_range' &&
      receiptBefore.types.join(',') === 'E32,B02',
    JSON.stringify(receiptBefore),
  );

  const refused = await call('POST', '/api/v1/pos/sales', sale, freshKey());
  const refusal = refused.json<Refusal>();
  check(
    'a sale with no receipt to draw is refused, naming the receipts it lacks',
    refused.statusCode === 400 && refusal.messageKey === 'pos.consumer_receipt_unavailable' && refusal.params?.['types'] === 'E32, B02',
    `HTTP ${refused.statusCode} ${refused.body.slice(0, 300)}`,
  );
  const persisted = await kept();
  check(
    'and nothing of it is kept: no sale, no stock moved, no entry',
    persisted.sales === 0 && persisted.entries === 0 && persisted.stock === 10,
    JSON.stringify(persisted),
  );

  // ── The range is registered: the same sale is numbered and posted ──────────────────────────────
  const range = await call('POST', '/api/v1/einvoicing/regime/ranges', {
    documentType: 'B02',
    startsAt: 1,
    endsAt: 100,
    validUntil: `${new Date().getUTCFullYear() + 1}-12-31`,
  });
  check('the DGII-authorised B02 range is registered', range.statusCode === 201, range.statusCode !== 201 ? range.body.slice(0, 300) : '');
  const after = await call('GET', '/api/v1/pos/context');
  check('the till then reads that the receipt can be drawn', after.json<{ fiscalReceipt?: FiscalReceipt }>().fiscalReceipt?.blocker === null);

  const sold = await call('POST', '/api/v1/pos/sales', sale, freshKey());
  const receipt = sold.json<Sale>();
  check(
    'the same sale now carries comprobante B0200000001 and its entries',
    sold.statusCode === 201 && receipt.fiscalNumber === 'B0200000001' && Boolean(receipt.journalEntryId) && Boolean(receipt.costJournalEntryId),
    sold.statusCode !== 201 ? sold.body.slice(0, 300) : JSON.stringify({ fiscalNumber: receipt.fiscalNumber }),
  );
  const saleLines = await company.query<{ code: string; debit: string; credit: string }>(
    `SELECT a.code, l.debit, l.credit FROM journal_entry_lines l JOIN accounts a ON a.id = l.account_id
      WHERE l.journal_entry_id = ANY($1::uuid[]) ORDER BY l.debit DESC, a.code`,
    [[receipt.journalEntryId, receipt.costJournalEntryId].filter(Boolean)],
  );
  const cashDebit = saleLines.find((line) => line.code === ledger.cash_code && Number(line.debit) === 118);
  const totalDebit = saleLines.reduce((sum, line) => sum + Number(line.debit), 0);
  const totalCredit = saleLines.reduce((sum, line) => sum + Number(line.credit), 0);
  check(
    'it posted 118 to the till’s cash, balanced, and the good left the stock',
    Boolean(cashDebit) && Math.abs(totalDebit - totalCredit) < 0.005 && (await stockOf()) === 9,
    JSON.stringify(saleLines.map((line) => [line.code, Number(line.debit), Number(line.credit)])),
  );

  // ── INV-03: the owner closes 18 short; the difference reaches the books ────────────────────────
  const closed = await call('POST', `/api/v1/pos/shifts/${shift.id}/close`, { closingBalance: 1100, closingNotes: 'QA: faltante de prueba' });
  const closedShift = closed.json<Shift>();
  check(
    'the owner closes 1 100 counted against 1 118 expected: 18 short',
    closed.statusCode === 201 && Number(closedShift.expectedBalance) === 1118 && Number(closedShift.closingVariance) === -18,
    closed.statusCode !== 201 ? closed.body.slice(0, 300) : JSON.stringify({ expected: closedShift.expectedBalance, variance: closedShift.closingVariance }),
  );
  const shortLines = await linesOf(company.query, closedShift.varianceJournalEntryId);
  check(
    'the shortage is posted in the close: Dr 5160 Faltantes y Sobrantes de Caja 18, Cr cash 18',
    JSON.stringify(shortLines) === JSON.stringify([['5160', 18, 0], [ledger.cash_code, 0, 18]]),
    JSON.stringify(shortLines),
  );
  const again = await call('POST', `/api/v1/pos/shifts/${shift.id}/close`, { closingBalance: 1100, closingNotes: 'QA: faltante de prueba' });
  check('a second close is refused: one entry per shift', again.statusCode === 400 && again.json<Refusal>().messageKey === 'pos.shift_already_closed', `HTTP ${again.statusCode}`);

  // ── Above the threshold the cashier is refused, and a supervisor closes ────────────────────────
  const threshold = await call('PATCH', '/api/v1/organizations/settings/pos', { fields: { posCashVarianceApprovalThreshold: 10 } });
  check('the company sets 10 as the most a cashier may close with', threshold.statusCode === 200, threshold.statusCode !== 200 ? threshold.body.slice(0, 300) : '');
  const cashier = await qaMemberSession(app, company, 'Cajero', ['pos:view', 'pos:operate']);
  check('a cashier who may ring sales but not manage shifts signs in', cashier.signedIn);
  const cashierTerminal = `${terminal}-2`;
  const cashierShift = (await cashier.call('POST', '/api/v1/pos/shifts', { terminalId: cashierTerminal, openingBalance: 500 })).json<Shift>();
  const cashierContext = (await cashier.call('GET', '/api/v1/pos/context')).json<{ fiscalReceipt?: FiscalReceipt }>();
  check('the cashier’s till reads the same: a receipt can be drawn', cashierContext.fiscalReceipt?.blocker === null);

  const overByCashier = await cashier.call('POST', `/api/v1/pos/shifts/${cashierShift.id}/close`, { closingBalance: 530, closingNotes: 'QA: sobrante de prueba' });
  const supervisorRefusal = overByCashier.json<Refusal>();
  const [stillOpen] = await company.query<{ status: string; variance_journal_entry_id: string | null }>(
    `SELECT status, variance_journal_entry_id FROM pos_shifts WHERE id = $1`,
    [cashierShift.id],
  );
  check(
    'the cashier cannot close 30 over: a supervisor must, and nothing was closed or posted',
    overByCashier.statusCode === 403 &&
      supervisorRefusal.messageKey === 'pos.variance_needs_supervisor' &&
      supervisorRefusal.params?.['variance'] === 30 &&
      supervisorRefusal.params?.['threshold'] === 10 &&
      stillOpen?.status === 'OPEN' &&
      stillOpen.variance_journal_entry_id === null,
    `HTTP ${overByCashier.statusCode} ${overByCashier.body.slice(0, 200)} / ${JSON.stringify(stillOpen)}`,
  );
  const bySupervisor = await call('POST', `/api/v1/pos/shifts/${cashierShift.id}/close`, { closingBalance: 530, closingNotes: 'QA: sobrante aceptado por el supervisor' });
  const overLines = await linesOf(company.query, bySupervisor.json<Shift>().varianceJournalEntryId);
  check(
    'the supervisor closes it, and the overage is posted the other way: Dr cash 30, Cr 5160 30',
    bySupervisor.statusCode === 201 && JSON.stringify(overLines) === JSON.stringify([[ledger.cash_code, 30, 0], ['5160', 0, 30]]),
    `HTTP ${bySupervisor.statusCode} ${JSON.stringify(overLines)}`,
  );

  // ── A drawer that balances posts nothing ─────────────────────────────────────────────────────────
  const balancedShift = (await cashier.call('POST', '/api/v1/pos/shifts', { terminalId: `${terminal}-3`, openingBalance: 200 })).json<Shift>();
  const balanced = await cashier.call('POST', `/api/v1/pos/shifts/${balancedShift.id}/close`, { closingBalance: 200 });
  check(
    'a drawer that balances closes without words and without an entry',
    balanced.statusCode === 201 && Number(balanced.json<Shift>().closingVariance) === 0 && !balanced.json<Shift>().varianceJournalEntryId,
    `HTTP ${balanced.statusCode} ${balanced.body.slice(0, 200)}`,
  );

  // ── The books follow the drawers ─────────────────────────────────────────────────────────────────
  const [cash] = await company.query<{ debit: string; credit: string }>(
    `SELECT COALESCE(sum(l.debit), 0) AS debit, COALESCE(sum(l.credit), 0) AS credit
       FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.journal_entry_id
      WHERE e.organization_id = $1 AND l.account_id = $2`,
    [company.organizationId, ledger.cash_id],
  );
  const [overShort] = await company.query<{ balance: string }>(
    `SELECT COALESCE(sum(l.debit - l.credit), 0) AS balance FROM journal_entry_lines l WHERE l.account_id = $1`,
    [ledger.over_short_id],
  );
  check(
    'the cash account moved exactly as the drawers did beyond their floats: +118 sold −18 short +30 over = 130; 5160 nets 12 over (a credit)',
    Number(cash.debit) - Number(cash.credit) === 130 && Number(overShort.balance) === -12,
    JSON.stringify({ cash: Number(cash.debit) - Number(cash.credit), overShort: Number(overShort.balance) }),
  );
  const entries = await company.query<{ system_reason: string; idempotency_key: string }>(
    `SELECT system_reason, idempotency_key FROM journal_entries WHERE organization_id = $1 AND system_reason = 'pos-cash-variance' ORDER BY idempotency_key`,
    [company.organizationId],
  );
  check(
    'each variance entry is the system’s, keyed to its shift',
    entries.length === 2 && entries.every((entry) => /^pos-shift:[0-9a-f-]{36}:variance$/.test(entry.idempotency_key)),
    JSON.stringify(entries),
  );

  // ── INV-04: discounts at the till ────────────────────────────────────────────────────────────────
  await discounts(app, company, cashier, terminal, productId, stockOf);

  // ── V5: the drawer counted by denomination, and each cashier sees their own ─────────────────────
  await cashSessions(app, company, cashier, terminal);

  // ── V6: scale labels, products sold by weight, and the drawer opened with no sale ───────────────
  await storeDevices(company, cashier, terminal);

  await app.close();
  if (failures.length) {
    console.error(`\n${failures.length} comprobación(es) fallaron.`);
    process.exit(1);
  }
  console.log('\nCaja: todas las comprobaciones pasaron.');
}

type Session = Awaited<ReturnType<typeof qaCompanySession>>;
type Member = Awaited<ReturnType<typeof qaMemberSession>>;
interface DiscountedSale extends Sale {
  subtotal: number | string;
  discountTotal: number | string;
  tax: number | string;
  total: number | string;
  items: Array<{ discountAmount?: number; lineSubtotal: number; lineTax: number }>;
}

/**
 * INV-04 over HTTP: who grants a discount, what the sale and its return post, and what the shift's
 * report says. The cashier rings on a till of their own; the owner — a supervisor — at that same
 * till, as a supervisor called to the counter does.
 */
async function discounts(
  app: Parameters<typeof qaMemberSession>[0],
  company: Session,
  cashier: Member,
  terminal: string,
  productId: string,
  stockOf: () => Promise<number>,
): Promise<void> {
  const { call } = company;
  const posSettings = (await call('GET', '/api/v1/organizations/settings/pos')).json<{ fields: Record<string, unknown> }>();
  const [discountAccount] = await company.query<{ code: string }>(
    `SELECT a.code FROM organization_settings s JOIN accounts a ON a.id = s.default_sales_discounts_id WHERE s.organization_id = $1`,
    [company.organizationId],
  );
  check(
    'a new company grants its cashiers no discount, and posts discounts to «Descuentos sobre ventas» (4300)',
    posSettings.fields['posCashierDiscountLimitBps'] === 0 && discountAccount?.code === '4300',
    JSON.stringify({ limit: posSettings.fields['posCashierDiscountLimitBps'], account: discountAccount?.code }),
  );
  const tooHigh = await call('PATCH', '/api/v1/organizations/settings/pos', { fields: { posCashierDiscountLimitBps: 10_001 } });
  check('a limit above 100 % is refused', tooHigh.statusCode === 400, `HTTP ${tooHigh.statusCode}`);

  const till = `${terminal}-4`;
  const shift = (await cashier.call('POST', '/api/v1/pos/shifts', { terminalId: till, openingBalance: 500 })).json<Shift>();
  const context = async () => (await cashier.call('GET', '/api/v1/pos/context')).json<{ cashierDiscountLimitBps?: number }>();
  check('the cashier’s till reads that it grants no discount', (await context()).cashierDiscountLimitBps === 0);
  const salesBefore = Number((await company.query<{ n: string }>(`SELECT count(*) AS n FROM pos_sales WHERE organization_id = $1`, [company.organizationId]))[0].n);
  const stockBefore = await stockOf();

  const oneUnit = (discountAmount: number) => {
    const subtotal = Math.round((100 - discountAmount) * 100) / 100;
    const tax = Math.round(subtotal * 0.18 * 100) / 100;
    const total = Math.round((subtotal + tax) * 100) / 100;
    return {
      terminalId: till,
      items: [{ productId, price: 100, quantity: 1, discountAmount }],
      subtotal,
      tax,
      total,
      payments: [{ method: 'cash', amount: total }],
    };
  };
  const supervisorOnly = await cashier.call('POST', '/api/v1/pos/sales', oneUnit(1), freshKey());
  check(
    'with no limit granted, a cashier’s 1.00 off is refused: a supervisor grants it',
    supervisorOnly.statusCode === 403 && supervisorOnly.json<Refusal>().messageKey === 'pos.discount_supervisor_only',
    `HTTP ${supervisorOnly.statusCode} ${supervisorOnly.body.slice(0, 200)}`,
  );

  const limit = await call('PATCH', '/api/v1/organizations/settings/pos', { fields: { posCashierDiscountLimitBps: 500 } });
  check('the company lets a cashier grant up to 5 % of a line', limit.statusCode === 200 && (await context()).cashierDiscountLimitBps === 500);
  const past = await cashier.call('POST', '/api/v1/pos/sales', oneUnit(5.01), freshKey());
  const pastRefusal = past.json<Refusal>();
  check(
    'a cashier’s 5.01 off 100.00 is refused, naming the product and the 5 %',
    past.statusCode === 403 &&
      pastRefusal.messageKey === 'pos.discount_needs_supervisor' &&
      pastRefusal.params?.['limit'] === 5 &&
      pastRefusal.params?.['product'] === 'QA Café molido 1 lb',
    `HTTP ${past.statusCode} ${past.body.slice(0, 200)}`,
  );
  const tooMuch = await cashier.call('POST', '/api/v1/pos/sales', { ...oneUnit(5), items: [{ productId, price: 100, quantity: 1, discountAmount: 100.01 }] }, freshKey());
  check('a discount larger than its line is refused', tooMuch.statusCode === 400 && tooMuch.json<Refusal>().messageKey === 'pos.discount_exceeds_line', `HTTP ${tooMuch.statusCode}`);
  const [refusedKept] = await company.query<{ n: string }>(`SELECT count(*) AS n FROM pos_sales WHERE organization_id = $1`, [company.organizationId]);
  check(
    'nothing of the refused sales is kept: no sale, no stock moved',
    Number(refusedKept.n) === salesBefore && (await stockOf()) === stockBefore,
    JSON.stringify({ sales: Number(refusedKept.n) - salesBefore, stock: await stockOf() }),
  );

  // 3 × 100.00 with 15.00 off — 5 %, within the limit: 285.00 and 51.30 of ITBIS.
  const within = await cashier.call(
    'POST',
    '/api/v1/pos/sales',
    {
      terminalId: till,
      items: [{ productId, price: 100, quantity: 3, discountAmount: 15 }],
      subtotal: 285,
      tax: 51.3,
      total: 336.3,
      payments: [{ method: 'cash', amount: 336.3 }],
    },
    freshKey(),
  );
  const discounted = within.json<DiscountedSale>();
  check(
    'within it, the cashier’s sale is priced net of the discount: 285.00 + 51.30 of ITBIS = 336.30',
    within.statusCode === 201 &&
      Number(discounted.subtotal) === 285 &&
      Number(discounted.discountTotal) === 15 &&
      Number(discounted.tax) === 51.3 &&
      Number(discounted.total) === 336.3 &&
      Number(discounted.items[0]?.discountAmount) === 15,
    within.statusCode !== 201 ? within.body.slice(0, 300) : JSON.stringify({ subtotal: discounted.subtotal, discountTotal: discounted.discountTotal, tax: discounted.tax, total: discounted.total }),
  );
  const saleLines = await linesOf(company.query, discounted.journalEntryId);
  const debit = saleLines.reduce((sum, [, d]) => sum + d, 0);
  const credit = saleLines.reduce((sum, [, , c]) => sum + c, 0);
  check(
    'its entry posts the revenue gross and the discount apart: Dr cash 336.30, Dr 4300 15.00, Cr revenue 300.00, Cr ITBIS 51.30',
    saleLines.some(([code, d]) => code === '4300' && d === 15) &&
      saleLines.some(([, d]) => d === 336.3) &&
      saleLines.some(([, , c]) => c === 300) &&
      saleLines.some(([, , c]) => c === 51.3) &&
      Math.abs(debit - credit) < 0.005,
    JSON.stringify(saleLines),
  );

  // A supervisor called to the cashier's till grants 20 % on their own session.
  const bySupervisor = await call('POST', '/api/v1/pos/sales', oneUnit(20), freshKey());
  const supervisorSale = bySupervisor.json<DiscountedSale>();
  const [onShift] = await company.query<{ shift_id: string }>(`SELECT "shiftId" AS shift_id FROM pos_sales WHERE id = $1`, [supervisorSale.id]);
  check(
    'a supervisor at the cashier’s till grants 20.00 off, on the cashier’s shift',
    bySupervisor.statusCode === 201 && Number(supervisorSale.discountTotal) === 20 && Number(supervisorSale.total) === 94.4 && onShift?.shift_id === shift.id,
    bySupervisor.statusCode !== 201 ? bySupervisor.body.slice(0, 300) : JSON.stringify({ total: supervisorSale.total, shift: onShift?.shift_id }),
  );

  // A return of one of the three: the price less its share of the discount, and that share back.
  const creditNotes = await call('POST', '/api/v1/einvoicing/regime/ranges', {
    documentType: 'B04',
    startsAt: 1,
    endsAt: 100,
    validUntil: `${new Date().getUTCFullYear() + 1}-12-31`,
  });
  check('the B04 range for credit notes is registered', creditNotes.statusCode === 201, creditNotes.statusCode !== 201 ? creditNotes.body.slice(0, 300) : '');
  const returned = await call(
    'POST',
    `/api/v1/pos/sales/${discounted.id}/returns`,
    { terminalId: till, lines: [{ lineIndex: 0, quantity: 1 }], refundMethod: 'cash', reason: 'QA: devolución de una unidad con descuento' },
    freshKey(),
  );
  const saleReturn = returned.json<DiscountedSale & { journalEntryId: string | null; fiscalNumber: string | null }>();
  check(
    'returning one unit refunds 95.00 + 17.10 = 112.10: its share of the 15.00 stays off',
    returned.statusCode === 201 &&
      Number(saleReturn.subtotal) === 95 &&
      Number(saleReturn.tax) === 17.1 &&
      Number(saleReturn.total) === 112.1 &&
      Number(saleReturn.items[0]?.discountAmount) === 5,
    returned.statusCode !== 201 ? returned.body.slice(0, 300) : JSON.stringify({ subtotal: saleReturn.subtotal, tax: saleReturn.tax, total: saleReturn.total, fiscalNumber: saleReturn.fiscalNumber }),
  );
  const returnLines = await linesOf(company.query, saleReturn.journalEntryId);
  check(
    'and its entry turns the sale’s around: Dr revenue 100.00, Dr ITBIS 17.10, Cr 4300 5.00, Cr cash 112.10',
    returnLines.some(([code, , c]) => code === '4300' && c === 5) &&
      returnLines.some(([, d]) => d === 100) &&
      returnLines.some(([, d]) => d === 17.1) &&
      returnLines.some(([, , c]) => c === 112.1),
    JSON.stringify(returnLines),
  );
  check('the returned unit is back in stock', (await stockOf()) === stockBefore - 3 - 1 + 1, String(await stockOf()));

  const report = (await cashier.call('GET', `/api/v1/pos/shifts/${shift.id}/report`)).json<{ discountsCount?: number; discountsTotal?: number }>();
  check(
    'the shift’s report counts the two discounted sales and what they were discounted: 35.00',
    report.discountsCount === 2 && Number(report.discountsTotal) === 35,
    JSON.stringify(report),
  );
}

/**
 * Doc 15, V5 over HTTP: the float and the cash-up counted note by note, kept with the shift and
 * refused when they do not add up; the company may require the count; and a cashier reads neither
 * the takings nor the sales of another cashier's shift.
 */
async function cashSessions(
  app: Parameters<typeof qaMemberSession>[0],
  company: Session,
  cashier: Member,
  terminal: string,
): Promise<void> {
  const { call } = company;
  const till = `${terminal}-v5`;
  const note = (value: number, quantity: number) => ({ value, form: 'NOTE', quantity });
  const coin = (value: number, quantity: number) => ({ value, form: 'COIN', quantity });
  const countsOf = (shiftId: string) =>
    company.query<{ stage: string; form: string; denomination: string; quantity: number }>(
      `SELECT stage, form, denomination, quantity FROM pos_shift_cash_counts WHERE shift_id = $1 ORDER BY stage, form DESC, denomination DESC`,
      [shiftId],
    );

  // ── The float, counted ───────────────────────────────────────────────────────────────────────────
  const wrongFloat = await cashier.call('POST', '/api/v1/pos/shifts', { terminalId: till, openingBalance: 600, openingCount: [note(200, 2), note(100, 1)] });
  const [noShift] = await company.query<{ n: string }>(`SELECT count(*) AS n FROM pos_shifts WHERE organization_id = $1 AND "terminalId" = $2`, [company.organizationId, till]);
  check(
    'a float whose count adds up to 500 is refused as 600, and no shift is opened',
    wrongFloat.statusCode === 400 && wrongFloat.json<Refusal>().messageKey === 'pos.cash_count.total_mismatch' && Number(noShift.n) === 0,
    `HTTP ${wrongFloat.statusCode} ${wrongFloat.body.slice(0, 200)} / ${noShift.n}`,
  );
  const opened = await cashier.call('POST', '/api/v1/pos/shifts', { terminalId: till, openingBalance: 500, openingCount: [note(200, 2), note(100, 1), coin(25, 0)] });
  const shift = opened.json<Shift>();
  const openingRows = await countsOf(shift.id);
  check(
    'the cashier opens with 2 × 200 and 1 × 100 counted: the float is 500 and the count is kept, lines of 0 dropped',
    opened.statusCode === 201 &&
      JSON.stringify(openingRows.map((r) => [r.stage, r.form, Number(r.denomination), r.quantity])) ===
        JSON.stringify([['OPENING', 'NOTE', 200, 2], ['OPENING', 'NOTE', 100, 1]]),
    `HTTP ${opened.statusCode} ${JSON.stringify(openingRows)}`,
  );

  // ── Another cashier sees whose the shift is, not its money ────────────────────────────────────────
  const other = await qaMemberSession(app, company, 'CajeroDos', ['pos:view', 'pos:operate']);
  check('a second cashier signs in', other.signedIn);
  const seen = (await other.call('GET', `/api/v1/pos/shifts/active?terminalId=${encodeURIComponent(till)}`)).json<Record<string, unknown>>();
  check(
    'the second cashier sees that the till is open and by whom, and none of its money',
    seen['id'] === shift.id && typeof seen['userId'] === 'string' && !('openingBalance' in seen) && !('cashSalesTotal' in seen),
    JSON.stringify(seen),
  );
  const foreignReport = await other.call('GET', `/api/v1/pos/shifts/${shift.id}/report`);
  check(
    'the second cashier cannot read the first one’s shift report',
    foreignReport.statusCode === 403 && foreignReport.json<Refusal>().messageKey === 'pos.shift_belongs_to_another_cashier',
    `HTTP ${foreignReport.statusCode}`,
  );
  const mine = (await cashier.call('GET', '/api/v1/pos/sales')).json<Sale[]>();
  const theirs = (await other.call('GET', '/api/v1/pos/sales')).json<Sale[]>();
  const foreignSale = mine[0] ? await other.call('GET', `/api/v1/pos/sales/${mine[0].id}`) : null;
  check(
    'the first cashier lists the sales of their shifts; the second lists none of them, nor opens one',
    mine.length > 0 && theirs.every((sale) => !mine.some((own) => own.id === sale.id)) &&
      foreignSale?.statusCode === 403 && foreignSale.json<Refusal>().messageKey === 'pos.sale_belongs_to_another_cashier',
    `${mine.length} / ${theirs.length} / HTTP ${foreignSale?.statusCode}`,
  );
  const supervisorReport = await call('GET', `/api/v1/pos/shifts/${shift.id}/report`);
  check('a supervisor reads any shift’s report', supervisorReport.statusCode === 200, `HTTP ${supervisorReport.statusCode}`);

  // ── The company requires the count ────────────────────────────────────────────────────────────────
  const required = await call('PATCH', '/api/v1/organizations/settings/pos', { fields: { posRequireCashCountByDenomination: true } });
  const context = (await cashier.call('GET', '/api/v1/pos/context')).json<{ requireCashCountByDenomination?: boolean }>();
  check('the company requires the count, and the till reads it', required.statusCode === 200 && context.requireCashCountByDenomination === true, `HTTP ${required.statusCode}`);
  const close = (body: Record<string, unknown>) => cashier.call('POST', `/api/v1/pos/shifts/${shift.id}/close`, body);
  const totalOnly = await close({ closingBalance: 500 });
  check('a cash-up by total alone is refused', totalOnly.statusCode === 400 && totalOnly.json<Refusal>().messageKey === 'pos.cash_count.required', `HTTP ${totalOnly.statusCode}`);
  const unknown = await close({ closingBalance: 300, closingCount: [note(300, 1)] });
  check(
    'a 300 note, which the peso does not have, is refused',
    unknown.statusCode === 400 && unknown.json<Refusal>().messageKey === 'pos.cash_count.unknown_denomination',
    `HTTP ${unknown.statusCode}`,
  );
  const mismatch = await close({ closingBalance: 500, closingCount: [note(200, 2), coin(25, 3)] });
  check(
    'a count of 475 stated as 500 is refused with both amounts',
    mismatch.statusCode === 400 &&
      mismatch.json<Refusal>().messageKey === 'pos.cash_count.total_mismatch' &&
      mismatch.json<Refusal>().params?.['counted'] === 475 &&
      mismatch.json<Refusal>().params?.['stated'] === 500,
    mismatch.body.slice(0, 200),
  );
  const [stillOpen] = await company.query<{ status: string }>(`SELECT status FROM pos_shifts WHERE id = $1`, [shift.id]);
  check('none of the refusals closed the shift', stillOpen?.status === 'OPEN', JSON.stringify(stillOpen));
  const closed = await close({ closingBalance: 500, closingCount: [note(200, 2), note(50, 1), coin(25, 2)] });
  const report = (await cashier.call('GET', `/api/v1/pos/shifts/${shift.id}/report`)).json<{
    cashCounts?: { opening: Array<{ value: number; quantity: number }>; closing: Array<{ value: number; quantity: number }> };
  }>();
  check(
    'counted as 2 × 200, 1 × 50 and 2 × 25 coins, the drawer closes balanced and its report shows both counts',
    closed.statusCode === 201 &&
      Number(closed.json<Shift>().closingVariance) === 0 &&
      report.cashCounts?.opening.length === 2 &&
      JSON.stringify(report.cashCounts?.closing.map((l) => [l.value, l.quantity])) === JSON.stringify([[200, 2], [50, 1], [25, 2]]),
    `HTTP ${closed.statusCode} ${JSON.stringify(report.cashCounts)}`,
  );

  // ── A count is kept as it was made ────────────────────────────────────────────────────────────────
  const [{ role }] = await company.query<{ role: string }>(`SELECT current_user AS role`);
  if (role === 'virtex_app') {
    let refused = '';
    try {
      await company.query(`UPDATE pos_shift_cash_counts SET quantity = 9 WHERE shift_id = $1`, [shift.id]);
    } catch (error) {
      refused = (error as Error).message;
    }
    check('the application cannot retouch a count: append-only for virtex_app', /permission denied/i.test(refused), refused || 'updated');
  }
  await call('PATCH', '/api/v1/organizations/settings/pos', { fields: { posRequireCashCountByDenomination: false } });
}

/**
 * V6 over HTTP: the scales' label layouts, a product's PLU (unique, kept without leading zeros), a
 * sale by weight, and the drawer opened with no sale.
 */
async function storeDevices(company: Session, cashier: Member, terminal: string): Promise<void> {
  const { call } = company;
  const till = `${terminal}-v6`;
  const weight = { prefix: '20', pluDigits: 5, value: 'WEIGHT', decimals: 3, weightUnit: 'KG', valueCheckDigit: false };
  const price = { prefix: '22', pluDigits: 4, value: 'PRICE', decimals: 2, valueCheckDigit: true };

  // ── The label layouts ───────────────────────────────────────────────────────────────────────────
  const none = await cashier.call('GET', '/api/v1/pos/scale-label-formats');
  check('a new company has no scale label layouts: the till reads no labels', none.statusCode === 200 && none.json<unknown[]>().length === 0, none.body.slice(0, 200));
  const byCashier = await cashier.call('PUT', '/api/v1/pos/scale-label-formats', { formats: [weight] });
  check('a cashier cannot change the layouts', byCashier.statusCode === 403, `HTTP ${byCashier.statusCode}`);
  const badUnit = await call('PUT', '/api/v1/pos/scale-label-formats', { formats: [{ ...weight, weightUnit: 'UND' }] });
  const twice = await call('PUT', '/api/v1/pos/scale-label-formats', { formats: [weight, { ...weight }] });
  const noRoom = await call('PUT', '/api/v1/pos/scale-label-formats', { formats: [{ ...price, pluDigits: 6 }] });
  check(
    'a layout no scale prints is refused: a weight unit that is not a mass, a prefix twice, a price check digit with no room',
    badUnit.statusCode === 400 &&
      twice.statusCode === 400 && twice.json<Refusal>().messageKey === 'pos.scale_label.repeated_prefix' &&
      noRoom.statusCode === 400 && noRoom.json<Refusal>().messageKey === 'pos.scale_label.value_check_digit_needs_4_or_5_digits',
    `${badUnit.statusCode} ${twice.body.slice(0, 120)} ${noRoom.body.slice(0, 120)}`,
  );
  const saved = await call('PUT', '/api/v1/pos/scale-label-formats', { formats: [price, weight] });
  const context = (await cashier.call('GET', '/api/v1/pos/context')).json<{ scaleLabelFormats?: Array<{ prefix: string; weightUnit: string }> }>();
  check(
    'the owner saves a weight layout (20) and a price layout (22); the till reads them, by prefix, with its context',
    saved.statusCode === 200 && JSON.stringify(context.scaleLabelFormats?.map((f) => [f.prefix, f.weightUnit])) === JSON.stringify([['20', 'KG'], ['22', '']]),
    `HTTP ${saved.statusCode} ${JSON.stringify(context.scaleLabelFormats)}`,
  );

  // ── A product sold by weight, with its PLU ──────────────────────────────────────────────────────
  const cheese = await call('POST', '/api/v1/inventory', {
    name: 'QA Queso de freír',
    sku: `QA-QSO-${Date.now()}`,
    price: 400,
    cost: 250,
    stock: 20,
    kind: 'GOOD',
    unitOfMeasure: 'KG',
    taxTreatment: 'EXEMPT',
    taxRate: 0,
    scalePlu: '00123',
  });
  const cheeseId = cheese.json<{ id: string; scalePlu?: string }>().id;
  check(
    'a cheese sold by the kilo is created with PLU «00123», kept as «123»',
    cheese.statusCode === 201 && cheese.json<{ scalePlu?: string }>().scalePlu === '123',
    cheese.body.slice(0, 200),
  );
  const clash = await call('POST', '/api/v1/inventory', { name: 'QA Jamón', sku: `QA-JAM-${Date.now()}`, price: 300, stock: 1, kind: 'GOOD', unitOfMeasure: 'KG', taxTreatment: 'EXEMPT', taxRate: 0, scalePlu: '0123' });
  check(
    'a second product with the same PLU written another way is refused, naming the field',
    clash.statusCode === 409 &&
      clash.json<{ fieldErrors?: Array<{ property: string }> }>().fieldErrors?.[0]?.property === 'scalePlu',
    `HTTP ${clash.statusCode} ${clash.body.slice(0, 200)}`,
  );
  const malformed = await call('POST', '/api/v1/inventory', { name: 'QA Mal', sku: `QA-MAL-${Date.now()}`, price: 1, kind: 'GOOD', scalePlu: '12A' });
  check('a PLU that is not 1 to 6 digits is refused', malformed.statusCode === 400 && /scale_plu_format|PLU/i.test(malformed.body), `HTTP ${malformed.statusCode}`);

  const opened = await call('POST', '/api/v1/pos/shifts', { terminalId: till, openingBalance: 0 });
  const shift = opened.json<Shift>();
  const catalogue = (await call('GET', `/api/v1/pos/catalog?terminalId=${encodeURIComponent(till)}`)).json<Array<{ id: string; weighed?: boolean; scalePlu?: string | null }>>();
  const listed = catalogue.find((item) => item.id === cheeseId);
  check('the till\'s catalogue says the cheese is weighed, with its PLU', listed?.weighed === true && listed?.scalePlu === '123', JSON.stringify(listed));

  // A label 2000123012353 read as 1.235 kg: the till sends that quantity, the server prices it.
  const sale = await call('POST', '/api/v1/pos/sales', {
    terminalId: till,
    items: [{ productId: cheeseId, price: 400, quantity: 1.235 }],
    subtotal: 494,
    tax: 0,
    total: 494,
    payments: [{ method: 'cash', amount: 500 }],
  }, freshKey());
  const [stock] = await company.query<{ stock: string }>(`SELECT stock FROM products WHERE id = $1`, [cheeseId]);
  const soldLine = sale.json<{ items?: Array<{ quantity: number | string }> }>().items?.[0];
  check(
    'a weighed sale of 1.235 kg is charged 494.00 and takes 1.235 kg from stock',
    sale.statusCode === 201 && Number(stock.stock) === 18.765 && Number(soldLine?.quantity) === 1.235,
    `HTTP ${sale.statusCode} stock ${stock?.stock} ${sale.statusCode !== 201 ? sale.body.slice(0, 300) : ''}`,
  );

  // ── The drawer opened with no sale ──────────────────────────────────────────────────────────────
  const byCashierOpening = await cashier.call('POST', `/api/v1/pos/shifts/${shift.id}/drawer-openings`, { reason: 'QA cambio' });
  check('a cashier cannot open the drawer with no sale', byCashierOpening.statusCode === 403, `HTTP ${byCashierOpening.statusCode}`);
  const noReason = await call('POST', `/api/v1/pos/shifts/${shift.id}/drawer-openings`, { reason: ' ' });
  check('an opening needs a reason', noReason.statusCode === 400, `HTTP ${noReason.statusCode}`);
  const opening = await call('POST', `/api/v1/pos/shifts/${shift.id}/drawer-openings`, { reason: 'QA cambio para el cliente' });
  const report = (await call('GET', `/api/v1/pos/shifts/${shift.id}/report`)).json<{ drawerOpenings?: Array<{ reason: string; openedBy: string }> }>();
  check(
    'a supervisor opens it with a reason, and the shift\'s report lists the opening',
    opening.statusCode === 201 && report.drawerOpenings?.length === 1 && report.drawerOpenings[0].reason === 'QA cambio para el cliente',
    `HTTP ${opening.statusCode} ${JSON.stringify(report.drawerOpenings)}`,
  );
  const [{ role }] = await company.query<{ role: string }>(`SELECT current_user AS role`);
  if (role === 'virtex_app') {
    let refused = '';
    try {
      await company.query(`UPDATE pos_drawer_openings SET reason = 'otro' WHERE shift_id = $1`, [shift.id]);
    } catch (error) {
      refused = (error as Error).message;
    }
    check('the application cannot retouch an opening: append-only for virtex_app', /permission denied/i.test(refused), refused || 'updated');
  }
  await call('POST', `/api/v1/pos/shifts/${shift.id}/close`, { closingBalance: 494 });
  const closed = await call('POST', `/api/v1/pos/shifts/${shift.id}/drawer-openings`, { reason: 'QA tarde' });
  check('no opening is recorded on a closed shift', closed.statusCode === 400 && closed.json<Refusal>().messageKey === 'pos.shift_already_closed', `HTTP ${closed.statusCode}`);
  await call('PUT', '/api/v1/pos/scale-label-formats', { formats: [] });
}

/** An entry's lines as `[code, debit, credit]`, debits first. */
async function linesOf(
  query: <T>(sql: string, params?: unknown[]) => Promise<T[]>,
  entryId: string | null | undefined,
): Promise<Array<[string, number, number]>> {
  if (!entryId) return [];
  const rows = await query<{ code: string; debit: string; credit: string }>(
    `SELECT a.code, l.debit, l.credit FROM journal_entry_lines l JOIN accounts a ON a.id = l.account_id
      WHERE l.journal_entry_id = $1 ORDER BY l.debit DESC, a.code`,
    [entryId],
  );
  return rows.map((row) => [row.code, Number(row.debit), Number(row.credit)]);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
