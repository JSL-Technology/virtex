/**
 * Executable proof that a production order reaches the stock and the books (audit 2026-11-07,
 * INV-20 and INV-OP-1), over the real HTTP API of a freshly provisioned Dominican QA company. Run it
 * as `virtex_app` too: every write meets row-level security.
 *
 * ## What this exists to stop from happening again
 *
 * INV-OP-1, as the audit executed it: order «QA-INV-OP-1» for 3 units of a product whose bill was
 * 2 × P1 + 0.5 × P4 was PATCHed to `COMPLETED` with `quantityProduced: 3` and answered 200 — while
 * the finished product's stock stayed 0, P1 and P4 never moved, and neither the kardex nor the
 * ledger heard of it. A factory running on that would sell stock it never recorded making and keep
 * on its books components it had already consumed.
 *
 * Now the status and the quantity produced are refused by name, and an order moves through its
 * transitions: release copies the bill onto it; reporting output issues the components in
 * proportion at their cost and receives the finished good carrying that value, with its kardex lines
 * and its entry, in one transaction; complete and cancel close it by the rules of what it did. Each
 * transition requires an `Idempotency-Key`, so a retried report does not produce twice.
 */
import { bootApplication, qaCompanySession } from './support/qa-company-session';

const failures: string[] = [];
const check = (label: string, ok: boolean, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(label);
};

let sequence = 0;
const freshKey = () => ({ 'idempotency-key': `qa-fabrica-${Date.now()}-${sequence++}` });

interface Refusal {
  messageKey?: string;
  params?: Record<string, unknown>;
  fieldErrors?: Array<{ property: string; key: string }>;
}
interface OrderComponent {
  lineNumber: number;
  componentProductId: string;
  quantityPerUnit: number;
  quantityIssued: number;
  valueIssued: number;
}
interface Report {
  id: string;
  sequence: number;
  quantity: number;
  materialValue: number;
  unitCost: number;
  journalEntryId: string | null;
}
interface Order {
  id: string;
  orderNumber: string;
  status: string;
  quantityProduced: number | string;
  releasedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  components?: OrderComponent[];
  reports?: Report[];
}
interface KardexRow {
  type: string;
  reference: string;
  sourceType: string;
  sourceId: string;
  quantity: number | string;
  value: number | string;
}

async function main(): Promise<void> {
  const app = await bootApplication();
  const company = await qaCompanySession(app, 'Fabrica', 'pro', 'DO');
  check('a Dominican company is provisioned and its owner signs in', company.signedIn, company.organizationId);
  const { call } = company;
  const stamp = Date.now();

  // ── The audit's data: P1, P4 and the finished product, with a bill of 2 × P1 + 0.5 × P4 ─────────
  const good = async (name: string, cost: number, stock: number) => {
    const created = await call('POST', '/api/v1/inventory', {
      name,
      sku: `QA-FAB-${name.replace(/\W+/g, '-').toUpperCase()}-${stamp}`,
      price: cost * 2 || 1_000,
      cost,
      stock,
      kind: 'GOOD',
      taxTreatment: 'TAXED',
      taxRate: 0.18,
    });
    if (created.statusCode !== 201) console.log(created.body.slice(0, 300));
    return created.json<{ id: string }>().id;
  };
  const p1 = await good('QA P1 Tablero', 50, 10);
  const p4 = await good('QA P4 Barniz', 40, 4);
  const table = await good('QA Mesa terminada', 0, 0);
  check('P1 (10 at 50), P4 (4 at 40) and the finished product (none) are created', Boolean(p1 && p4 && table));

  const stockOf = async (id: string) =>
    Number((await company.query<{ stock: string }>(`SELECT stock FROM products WHERE id = $1`, [id]))[0]?.stock);
  const costOf = async (id: string) =>
    Number((await company.query<{ cost: string }>(`SELECT cost FROM products WHERE id = $1`, [id]))[0]?.cost);

  const bom = await call('POST', '/api/v1/manufacturing/bills-of-materials', {
    name: `QA LdM Mesa ${stamp}`,
    productId: table,
    items: [
      { componentProductId: p1, quantity: 2 },
      { componentProductId: p4, quantity: 0.5 },
    ],
  });
  check('the bill 2 × P1 + 0.5 × P4 is registered', bom.statusCode === 201, bom.statusCode !== 201 ? bom.body.slice(0, 300) : '');

  const created = await call('POST', '/api/v1/manufacturing/orders', {
    orderNumber: `QA-INV-OP-1-${stamp}`,
    productId: table,
    quantityPlanned: 3,
  });
  const order = created.json<Order>();
  check('order QA-INV-OP-1 is planned for 3 units', created.statusCode === 201 && order.status === 'PLANNED', created.body.slice(0, 200));

  // ── INV-OP-1 itself: the PATCH that completed an order without moving anything ─────────────────
  const patched = await call('PATCH', `/api/v1/manufacturing/orders/${order.id}`, { status: 'COMPLETED', quantityProduced: 3 });
  const refusal = patched.json<Refusal>();
  const keys = (refusal.fieldErrors ?? []).map((error) => error.key);
  check(
    'PATCH {status: COMPLETED, quantityProduced: 3} is refused by name, as the audit ran it',
    patched.statusCode === 400 &&
      keys.includes('manufacturing.order_status_through_transitions') &&
      keys.includes('manufacturing.order_output_through_reports'),
    `HTTP ${patched.statusCode} ${JSON.stringify(keys)}`,
  );
  const afterPatch = (await call('GET', `/api/v1/manufacturing/orders/${order.id}`)).json<Order>();
  check(
    'and nothing changed: the order is still planned, the finished product still holds 0',
    afterPatch.status === 'PLANNED' && Number(afterPatch.quantityProduced) === 0 && (await stockOf(table)) === 0,
  );

  // ── Release: the bill copied onto the order ──────────────────────────────────────────────────────
  const unkeyed = await call('POST', `/api/v1/manufacturing/orders/${order.id}/release`);
  check('a transition without an Idempotency-Key is refused, not executed', unkeyed.statusCode >= 400, `HTTP ${unkeyed.statusCode}`);
  const released = await call('POST', `/api/v1/manufacturing/orders/${order.id}/release`, undefined, freshKey());
  const releasedOrder = released.json<Order>();
  check(
    'release copies the bill onto the order: line 1 P1 × 2, line 2 P4 × 0.5',
    released.statusCode === 200 &&
      releasedOrder.status === 'RELEASED' &&
      Boolean(releasedOrder.releasedAt) &&
      JSON.stringify(releasedOrder.components?.map((c) => [c.lineNumber, c.componentProductId, Number(c.quantityPerUnit)])) ===
        JSON.stringify([
          [1, p1, 2],
          [2, p4, 0.5],
        ]),
    released.statusCode !== 200 ? released.body.slice(0, 300) : JSON.stringify(releasedOrder.components?.map((c) => [c.lineNumber, Number(c.quantityPerUnit)])),
  );
  check('releasing moves nothing yet', (await stockOf(p1)) === 10 && (await stockOf(p4)) === 4 && (await stockOf(table)) === 0);

  // ── Output: the components leave, the finished good enters, the entry books it ───────────────────
  const outputKey = freshKey();
  const reported = await call('POST', `/api/v1/manufacturing/orders/${order.id}/output`, { quantity: 3 }, outputKey);
  const afterOutput = reported.json<Order>();
  const report = afterOutput.reports?.[0];
  check(
    'reporting 3 units: P1 10 → 4, P4 4 → 2.5, finished 0 → 3',
    reported.statusCode === 201 && (await stockOf(p1)) === 4 && (await stockOf(p4)) === 2.5 && (await stockOf(table)) === 3,
    reported.statusCode !== 201 ? reported.body.slice(0, 300) : JSON.stringify([await stockOf(p1), await stockOf(p4), await stockOf(table)]),
  );
  check(
    'the finished good enters at what its components cost: (6 × 50 + 1.5 × 40) / 3 = 120',
    Number(report?.materialValue) === 360 && Number(report?.unitCost) === 120 && (await costOf(table)) === 120,
    JSON.stringify({ materialValue: report?.materialValue, unitCost: report?.unitCost, cost: await costOf(table) }),
  );
  check(
    'the order says what it consumed beside what it planned: P1 6 for 300, P4 1.5 for 60',
    JSON.stringify(afterOutput.components?.map((c) => [Number(c.quantityIssued), Number(c.valueIssued)])) ===
      JSON.stringify([
        [6, 300],
        [1.5, 60],
      ]) &&
      afterOutput.status === 'IN_PROGRESS' &&
      Number(afterOutput.quantityProduced) === 3,
  );

  const kardex = async (productId: string) =>
    (await call('GET', `/api/v1/inventory/movements?productId=${productId}`)).json<{ items?: KardexRow[]; data?: KardexRow[] }>();
  const rowsOf = (page: { items?: KardexRow[]; data?: KardexRow[] }) => page.items ?? page.data ?? [];
  const reference = `${order.orderNumber}/1`;
  const issueP1 = rowsOf(await kardex(p1)).find((row) => row.type === 'PRODUCTION_ISSUE');
  const issueP4 = rowsOf(await kardex(p4)).find((row) => row.type === 'PRODUCTION_ISSUE');
  const receipt = rowsOf(await kardex(table)).find((row) => row.type === 'PRODUCTION_RECEIPT');
  check(
    'the kardex shows each move, pointing back at the report: P1 −6 (−300), P4 −1.5 (−60), finished +3 (+360)',
    Number(issueP1?.quantity) === -6 &&
      Number(issueP1?.value) === -300 &&
      Number(issueP4?.quantity) === -1.5 &&
      Number(issueP4?.value) === -60 &&
      Number(receipt?.quantity) === 3 &&
      Number(receipt?.value) === 360 &&
      [issueP1, issueP4, receipt].every((row) => row?.reference === reference && row?.sourceType === 'production_report' && row?.sourceId === report?.id),
    JSON.stringify([issueP1, issueP4, receipt].map((row) => row && [row.type, row.quantity, row.value, row.reference])),
  );

  const [entry] = await company.query<{ description: string; system_reason: string; idempotency_key: string; status: string }>(
    `SELECT description, system_reason, idempotency_key, status FROM journal_entries WHERE id = $1`,
    [report?.journalEntryId ?? null],
  );
  const lines = await linesOf(company.query, report?.journalEntryId);
  const [inventoryAccount] = await company.query<{ code: string }>(
    `SELECT a.code FROM organization_settings s JOIN accounts a ON a.id = s.default_inventory_id WHERE s.organization_id = $1`,
    [company.organizationId],
  );
  check(
    'the run is booked: Dr Inventory 360 for the finished good, Cr Inventory 300 and 60 for the components',
    Boolean(entry) &&
      entry.description === `Producción ${reference}` &&
      entry.system_reason === 'production-report' &&
      entry.idempotency_key === `production-report:${report?.id}` &&
      JSON.stringify(lines) ===
        JSON.stringify([
          [inventoryAccount?.code, 360, 0, `Entrada de producto terminado: QA Mesa terminada`],
          [inventoryAccount?.code, 0, 300, `Consumo en producción: QA P1 Tablero`],
          [inventoryAccount?.code, 0, 60, `Consumo en producción: QA P4 Barniz`],
        ]),
    JSON.stringify({ entry, lines }),
  );

  // ── A retried report does not produce twice ──────────────────────────────────────────────────────
  const retried = await call('POST', `/api/v1/manufacturing/orders/${order.id}/output`, { quantity: 3 }, outputKey);
  check(
    'the same report retried with its key answers as before and moves nothing more',
    retried.statusCode === 201 && (await stockOf(table)) === 3 && (await stockOf(p1)) === 4 && (retried.json<Order>().reports?.length ?? 0) === 1,
    `HTTP ${retried.statusCode}, finished ${await stockOf(table)}`,
  );

  // ── Output the warehouse cannot cover: refused, nothing moved ────────────────────────────────────
  const short = await call('POST', `/api/v1/manufacturing/orders/${order.id}/output`, { quantity: 5 }, freshKey());
  check(
    '5 more units need 10 × P1 and 4 are held: refused, and nothing moved',
    short.statusCode === 400 &&
      short.json<Refusal>().messageKey === 'inventory.not_enough_stock_in_warehouse' &&
      (await stockOf(p1)) === 4 &&
      (await stockOf(p4)) === 2.5 &&
      (await stockOf(table)) === 3,
    `HTTP ${short.statusCode} ${short.json<Refusal>().messageKey}`,
  );

  // ── Complete, and what a closed order refuses ────────────────────────────────────────────────────
  const cancelProduced = await call('POST', `/api/v1/manufacturing/orders/${order.id}/cancel`, { reason: 'Prueba QA' }, freshKey());
  check(
    'an order that produced is not cancelled: it is completed',
    cancelProduced.statusCode === 409 && cancelProduced.json<Refusal>().messageKey === 'manufacturing.order_with_output_complete_instead',
    `HTTP ${cancelProduced.statusCode}`,
  );
  const completed = await call('POST', `/api/v1/manufacturing/orders/${order.id}/complete`, undefined, freshKey());
  check(
    'complete closes it with its date',
    completed.statusCode === 200 && completed.json<Order>().status === 'COMPLETED' && Boolean(completed.json<Order>().completedAt),
    completed.body.slice(0, 200),
  );
  const late = await call('POST', `/api/v1/manufacturing/orders/${order.id}/output`, { quantity: 1 }, freshKey());
  check(
    'a completed order takes no more output',
    late.statusCode === 409 && late.json<Refusal>().messageKey === 'manufacturing.order_not_on_the_floor',
    `HTTP ${late.statusCode}`,
  );
  const editClosed = await call('PATCH', `/api/v1/manufacturing/orders/${order.id}`, { endDate: '2027-01-31' });
  check('a closed order is not edited', editClosed.statusCode === 409 && editClosed.json<Refusal>().messageKey === 'manufacturing.order_closed', `HTTP ${editClosed.statusCode}`);

  // ── An order that never produced is cancelled, with its reason ───────────────────────────────────
  const second = (
    await call('POST', '/api/v1/manufacturing/orders', { orderNumber: `QA-OP-2-${stamp}`, productId: table, quantityPlanned: 1 })
  ).json<Order>();
  await call('POST', `/api/v1/manufacturing/orders/${second.id}/release`, undefined, freshKey());
  const fixedPlan = await call('PATCH', `/api/v1/manufacturing/orders/${second.id}`, { quantityPlanned: 4 });
  check(
    'a released order keeps its plan',
    fixedPlan.statusCode === 409 && fixedPlan.json<Refusal>().messageKey === 'manufacturing.order_plan_fixed_once_released',
    `HTTP ${fixedPlan.statusCode}`,
  );
  const completeEmpty = await call('POST', `/api/v1/manufacturing/orders/${second.id}/complete`, undefined, freshKey());
  check(
    'an order that produced nothing is not completed',
    completeEmpty.statusCode === 409 && completeEmpty.json<Refusal>().messageKey === 'manufacturing.order_without_output_cancel_instead',
    `HTTP ${completeEmpty.statusCode}`,
  );
  const cancelled = await call('POST', `/api/v1/manufacturing/orders/${second.id}/cancel`, { reason: 'Falta de material' }, freshKey());
  check(
    'it is cancelled, with the date and the reason',
    cancelled.statusCode === 200 &&
      cancelled.json<Order>().status === 'CANCELLED' &&
      Boolean(cancelled.json<Order>().cancelledAt) &&
      cancelled.json<Order>().cancellationReason === 'Falta de material',
    cancelled.body.slice(0, 200),
  );

  // ── A bill in another unit than the stock unit is refused until conversions exist (INV-14) ──────
  const [kilogram] = await company.query<{ id: string }>(`SELECT id FROM unit_of_measure WHERE symbol = 'KG'`);
  const inKilos = await call('POST', '/api/v1/manufacturing/bills-of-materials', {
    name: `QA LdM en kilos ${stamp}`,
    productId: table,
    isActive: false,
    items: [{ componentProductId: p1, quantity: 2, unitOfMeasureId: kilogram?.id }],
  });
  const third = (
    await call('POST', '/api/v1/manufacturing/orders', {
      orderNumber: `QA-OP-3-${stamp}`,
      productId: table,
      quantityPlanned: 1,
      billOfMaterialId: inKilos.json<{ id: string }>().id,
    })
  ).json<Order>();
  // Named but inactive is refused first; activated, the unit is.
  const inactive = await call('POST', `/api/v1/manufacturing/orders/${third.id}/release`, undefined, freshKey());
  await call('PATCH', `/api/v1/manufacturing/bills-of-materials/${inKilos.json<{ id: string }>().id}`, { isActive: true });
  const wrongUnit = await call('POST', `/api/v1/manufacturing/orders/${third.id}/release`, undefined, freshKey());
  check(
    'a bill that is not active, or that states P1 in kilograms while P1 is stocked by the unit, is not released',
    inactive.statusCode === 400 &&
      inactive.json<Refusal>().messageKey === 'manufacturing.bom_inactive' &&
      wrongUnit.statusCode === 400 &&
      wrongUnit.json<Refusal>().messageKey === 'inventory.production_unit_differs_from_stock_unit',
    `HTTP ${inactive.statusCode} ${inactive.json<Refusal>().messageKey} / HTTP ${wrongUnit.statusCode} ${wrongUnit.json<Refusal>().messageKey}`,
  );

  await app.close();
  if (failures.length) {
    console.error(`\n${failures.length} comprobación(es) fallaron.`);
    process.exit(1);
  }
  console.log('\nFabricación: todas las comprobaciones pasaron.');
}

/** An entry's lines as `[code, debit, credit, description]`, debits first. */
async function linesOf(
  query: <T>(sql: string, params?: unknown[]) => Promise<T[]>,
  entryId: string | null | undefined,
): Promise<Array<[string, number, number, string]>> {
  if (!entryId) return [];
  const rows = await query<{ code: string; debit: string; credit: string; description: string }>(
    `SELECT a.code, l.debit, l.credit, l.description FROM journal_entry_lines l JOIN accounts a ON a.id = l.account_id
      WHERE l.journal_entry_id = $1 ORDER BY l.debit DESC, l.credit DESC`,
    [entryId],
  );
  return rows.map((row) => [row.code, Number(row.debit), Number(row.credit), row.description]);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
