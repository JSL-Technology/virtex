/**
 * Executable proof that goods promised to a customer are set aside, that no other sale can take
 * them, and that the promise ends with the document that made it (audit 2026-11-07, INV-07), over
 * the real HTTP API of a freshly provisioned Dominican QA company. Run it as `virtex_app` too: every
 * write meets row-level security.
 *
 * ## What this exists to stop from happening again
 *
 * The till showed the product's single company-wide quantity, and an accepted quote set nothing
 * aside: a cashier could sell, at another branch or at the same one, the very goods a sales rep had
 * just promised, and the invoice for that quote then failed — or worse, was issued against stock the
 * warehouse no longer had. Now:
 *
 *  - accepting a quote reserves its goods in the warehouse it ships from, and says what could not be
 *    covered instead of failing;
 *  - `GET /inventory/stock` shows on hand, reserved and available; the till's catalogue shows what
 *    THAT terminal's warehouse can still sell;
 *  - a sale that would dip into goods reserved for another document is refused, naming the product,
 *    the warehouse and how much is free; nothing of it is kept;
 *  - the invoice the quote becomes takes the reservation over; issuing it consumes what left and
 *    frees the rest; discarding the draft or rejecting the quote frees it all;
 *  - the level's reserved quantity always equals the sum of the open reservations.
 */
import { bootApplication, qaCompanySession } from './support/qa-company-session';

const failures: string[] = [];
const check = (label: string, ok: boolean, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(label);
};

let sequence = 0;
const freshKey = () => ({ 'idempotency-key': `qa-reservas-${Date.now()}-${sequence++}` });

interface Refusal {
  messageKey?: string;
  params?: Record<string, unknown>;
}
interface StockRow {
  productId: string;
  warehouseId: string;
  quantityOnHand: number;
  quantityReserved: number;
  quantityAvailable: number;
}
interface ReservationRow {
  sourceType: string;
  sourceId: string;
  reference: string;
  quantity: number;
  quantityOpen: number;
  quantityConsumed: number;
  quantityReleased: number;
  quantityTransferred: number;
  status: string;
  closeReason: string | null;
}
interface Quote {
  id: string;
  quoteNumber: string;
  status: string;
  invoiceId: string | null;
  stockShortfalls?: Array<{ productId: string; requested: number; setAside: number; shortfall: number }>;
}

async function main(): Promise<void> {
  const app = await bootApplication();
  const company = await qaCompanySession(app, 'Reservas', 'pro', 'DO');
  check('a Dominican company is provisioned and its owner signs in', company.signedIn, company.organizationId);
  const { call } = company;
  // Every write carries its own idempotency key, as the clients send one.
  const post = (url: string, payload?: unknown, headers: Record<string, string> = freshKey()) => call('POST', url, payload, headers);
  // Dated on the company's own calendar, as the server validates them (`organizationToday`).
  const today = company.day(0);
  const inAMonth = company.day(30);
  const terminal = `qa-reservas-${Date.now()}`;

  // ── A good with 10 units, and a customer ───────────────────────────────────────────────────────
  const product = await post('/api/v1/inventory', {
    name: 'QA Silla plegable',
    sku: `QA-SILLA-${Date.now()}`,
    price: 500,
    cost: 300,
    stock: 10,
    kind: 'GOOD',
    taxTreatment: 'TAXED',
    taxRate: 0.18,
  });
  const productId = product.json<{ id: string }>().id;
  check('a taxed good is created holding 10 units', product.statusCode === 201 && Boolean(productId), product.statusCode !== 201 ? product.body.slice(0, 300) : productId);

  const customer = await post('/api/v1/customers', { companyName: 'QA Eventos del Caribe', country: 'DO' });
  const customerId = customer.json<{ id: string }>().id;
  check('a customer is created', customer.statusCode === 201 && Boolean(customerId), customer.statusCode !== 201 ? customer.body.slice(0, 300) : customerId);

  const stockRow = async (): Promise<StockRow | undefined> => {
    const response = await call('GET', `/api/v1/inventory/stock?productId=${productId}&includeZero=true`);
    return response.json<{ items: StockRow[] }>().items?.[0];
  };
  const reservationsOf = async (query: string): Promise<ReservationRow[]> =>
    (await call('GET', `/api/v1/inventory/reservations?status=ALL&${query}`)).json<{ items: ReservationRow[] }>().items ?? [];
  const invariant = async () =>
    company.query<{ drift: string }>(
      `SELECT count(*) AS drift FROM stock_levels l
        WHERE l.organization_id = $1
          AND l.quantity_reserved <> COALESCE((SELECT sum(r.quantity_open) FROM stock_reservations r
                                                WHERE r.organization_id = l.organization_id AND r.product_id = l.product_id
                                                  AND r.warehouse_id = l.warehouse_id AND r.status = 'OPEN'), 0)`,
      [company.organizationId],
    );
  const quote = async (quantity: number): Promise<Quote> => {
    const created = await post('/api/v1/sales/quotes', {
      customerId,
      issueDate: today,
      expiryDate: inAMonth,
      lines: [{ productId, description: 'Silla plegable', quantity, unitPrice: 500 }],
    });
    const body = created.json<Quote>();
    if (created.statusCode !== 201) throw new Error(`POST /quotes → ${created.statusCode} ${created.body.slice(0, 300)}`);
    const sent = await post(`/api/v1/sales/quotes/${body.id}/send`);
    if (sent.statusCode >= 300) throw new Error(`send → ${sent.statusCode} ${sent.body.slice(0, 300)}`);
    return body;
  };

  // ── Accepting sets the goods aside ─────────────────────────────────────────────────────────────
  const first = await quote(6);
  const accepted = await post(`/api/v1/sales/quotes/${first.id}/accept`);
  const acceptedView = accepted.json<Quote>();
  check(
    'accepting a quote for 6 of the 10 units sets them aside, with nothing short',
    accepted.statusCode < 300 && acceptedView.status === 'ACCEPTED' && (acceptedView.stockShortfalls ?? []).length === 0,
    accepted.statusCode >= 300 ? accepted.body.slice(0, 300) : JSON.stringify(acceptedView.stockShortfalls),
  );
  const afterAccept = await stockRow();
  check(
    'the stock screen shows 10 on hand, 6 reserved, 4 available',
    afterAccept?.quantityOnHand === 10 && afterAccept.quantityReserved === 6 && afterAccept.quantityAvailable === 4,
    JSON.stringify(afterAccept),
  );
  const [held] = await reservationsOf(`sourceType=quote&sourceId=${first.id}`);
  check(
    'the reservations screen names the quote that holds them',
    held?.status === 'OPEN' && held.quantityOpen === 6 && held.reference === first.quoteNumber,
    JSON.stringify(held),
  );

  // ── A second promise beyond what is left: accepted, and the shortfall said ────────────────────
  const second = await quote(5);
  const short = await post(`/api/v1/sales/quotes/${second.id}/accept`);
  const shortView = short.json<Quote>();
  check(
    'a second quote for 5 when 4 are free is accepted, and the 1 the warehouse cannot cover is said',
    short.statusCode < 300 &&
      shortView.stockShortfalls?.length === 1 &&
      Number(shortView.stockShortfalls[0].requested) === 5 &&
      Number(shortView.stockShortfalls[0].setAside) === 4 &&
      Number(shortView.stockShortfalls[0].shortfall) === 1,
    JSON.stringify(shortView.stockShortfalls),
  );
  const afterShort = await stockRow();
  check(
    'it sets aside only the 4 that were free — never more than the shelf holds: 10 reserved, 0 available',
    afterShort?.quantityReserved === 10 && afterShort.quantityAvailable === 0,
    JSON.stringify(afterShort),
  );

  // ── Rejecting it frees what it held ────────────────────────────────────────────────────────────
  const rejected = await post(`/api/v1/sales/quotes/${second.id}/reject`, { reason: 'El cliente compró en otra tienda' });
  const [freed] = await reservationsOf(`sourceType=quote&sourceId=${second.id}`);
  const afterReject = await stockRow();
  check(
    'rejecting that quote frees its 4: the row is RELEASED «rejected», 6 reserved, 4 available',
    rejected.statusCode < 300 && freed?.status === 'RELEASED' && freed.closeReason === 'rejected' && freed.quantityReleased === 4 &&
      afterReject?.quantityReserved === 6 && afterReject.quantityAvailable === 4,
    JSON.stringify({ freed, afterReject }),
  );

  // ── The till: what its warehouse can still sell, and nothing reserved ─────────────────────────
  const range = await post('/api/v1/einvoicing/regime/ranges', {
    documentType: 'B02',
    startsAt: 1,
    endsAt: 100,
    validUntil: `${new Date().getUTCFullYear() + 1}-12-31`,
  });
  check('the DGII-authorised B02 range is registered', range.statusCode === 201, range.statusCode !== 201 ? range.body.slice(0, 300) : '');
  const opened = await post('/api/v1/pos/shifts', { terminalId: terminal, openingBalance: 1000 });
  check('a shift is opened on a new terminal', opened.statusCode === 201, opened.statusCode !== 201 ? opened.body.slice(0, 300) : '');
  const catalogue = await call('GET', `/api/v1/pos/catalog?terminalId=${encodeURIComponent(terminal)}`);
  const offered = catalogue.json<Array<{ id: string; stock: number }>>().find((item) => item.id === productId);
  check('the till’s catalogue offers 4 — not the 10 on the shelf', catalogue.statusCode === 200 && offered?.stock === 4, JSON.stringify(offered));

  const sale = (quantity: number) => ({
    terminalId: terminal,
    items: [{ productId, price: 500, quantity }],
    subtotal: 500 * quantity,
    tax: 90 * quantity,
    total: 590 * quantity,
    payments: [{ method: 'cash', amount: 590 * quantity }],
  });
  const salesCount = async () =>
    Number((await company.query<{ n: string }>(`SELECT count(*) AS n FROM pos_sales WHERE organization_id = $1`, [company.organizationId]))[0].n);
  const refused = await post('/api/v1/pos/sales', sale(5), freshKey());
  const refusal = refused.json<Refusal>();
  check(
    'selling 5 at the till is refused: 1 of them is promised to the quote, and the message says how many are free',
    refused.statusCode === 400 &&
      refusal.messageKey === 'inventory.stock_reserved_for_other_documents' &&
      Number(refusal.params?.['available']) === 4 &&
      Number(refusal.params?.['reserved']) === 6,
    `HTTP ${refused.statusCode} ${refused.body.slice(0, 300)}`,
  );
  check('and nothing of it is kept: no sale, the stock untouched', (await salesCount()) === 0 && (await stockRow())?.quantityOnHand === 10);
  const sold = await post('/api/v1/pos/sales', sale(4), freshKey());
  const afterSale = await stockRow();
  check(
    'the 4 that are free sell: 6 on hand, all 6 still reserved for the quote',
    sold.statusCode === 201 && afterSale?.quantityOnHand === 6 && afterSale.quantityReserved === 6 && afterSale.quantityAvailable === 0,
    sold.statusCode !== 201 ? sold.body.slice(0, 300) : JSON.stringify(afterSale),
  );

  // ── The quote becomes an invoice: the reservation passes to it; issuing it consumes ────────────
  const converted = await post(`/api/v1/sales/quotes/${first.id}/convert-to-invoice`, undefined, freshKey());
  const invoice = converted.json<{ id: string; invoiceNumber: string }>();
  const [passedQuote] = await reservationsOf(`sourceType=quote&sourceId=${first.id}`);
  const [passedInvoice] = await reservationsOf(`sourceType=invoice&sourceId=${invoice.id}`);
  check(
    'converting it passes the 6 to the invoice draft, by its number; the quote keeps the record that it held them',
    converted.statusCode === 201 &&
      passedQuote?.status === 'TRANSFERRED' && passedQuote.quantityTransferred === 6 && passedQuote.closeReason === 'transferred' &&
      passedInvoice?.status === 'OPEN' && passedInvoice.quantityOpen === 6 &&
      passedInvoice.reference === invoice.invoiceNumber,
    converted.statusCode !== 201 ? converted.body.slice(0, 300) : JSON.stringify({ passedQuote, passedInvoice }),
  );
  const issued = await post(`/api/v1/invoices/${invoice.id}/issue`, { fiscalDocumentType: 'B02' }, freshKey());
  const [consumed] = await reservationsOf(`sourceType=invoice&sourceId=${invoice.id}`);
  const afterIssue = await stockRow();
  check(
    'issuing the invoice takes the 6 it reserved: FULFILLED, 6 dispatched, 0 on hand and 0 reserved',
    issued.statusCode === 200 && consumed?.status === 'FULFILLED' && consumed.quantityConsumed === 6 &&
      afterIssue?.quantityOnHand === 0 && afterIssue.quantityReserved === 0,
    issued.statusCode !== 200 ? issued.body.slice(0, 300) : JSON.stringify({ consumed, afterIssue }),
  );

  // ── A draft discarded frees its goods ──────────────────────────────────────────────────────────
  const restock = await post('/api/v1/inventory/adjustments', {
    date: today,
    warehouseId: afterAccept?.warehouseId,
    reason: 'QA reposición',
    lines: [{ productId, countedQuantity: 3, unitCost: 300 }],
  });
  const restockId = restock.json<{ id: string }>().id;
  const posted = restockId ? await post(`/api/v1/inventory/adjustments/${restockId}/post`, {}) : restock;
  check('3 units are counted back in', posted.statusCode < 300 && (await stockRow())?.quantityOnHand === 3, posted.statusCode >= 300 ? posted.body.slice(0, 300) : '');
  const third = await quote(2);
  await post(`/api/v1/sales/quotes/${third.id}/accept`);
  const draft = (await post(`/api/v1/sales/quotes/${third.id}/convert-to-invoice`, undefined, freshKey())).json<{ id: string }>();
  const discarded = await call('DELETE', `/api/v1/invoices/${draft.id}`);
  const [dropped] = await reservationsOf(`sourceType=invoice&sourceId=${draft.id}`);
  const afterDiscard = await stockRow();
  check(
    'discarding the draft it became frees the 2: RELEASED «discarded», 3 available again',
    discarded.statusCode === 204 && dropped?.status === 'RELEASED' && dropped.closeReason === 'discarded' &&
      afterDiscard?.quantityReserved === 0 && afterDiscard.quantityAvailable === 3,
    discarded.statusCode !== 204 ? discarded.body.slice(0, 300) : JSON.stringify({ dropped, afterDiscard }),
  );

  const [{ drift }] = await invariant();
  check('every level’s reserved quantity equals the sum of its open reservations', Number(drift) === 0, `levels out of step: ${drift}`);

  await app.close();
  if (failures.length) {
    console.error(`\n${failures.length} comprobación(es) fallaron.`);
    process.exit(1);
  }
  console.log('\nReservas de existencias verificadas.');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
