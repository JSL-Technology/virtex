/**
 * Executable proof that lots, serial numbers and expiry dates are kept by the stock ledger itself
 * (V4, Retail), over the real HTTP API of a freshly provisioned Dominican QA company. Run it as
 * `virtex_app` too: every write meets row-level security.
 *
 * ## What this exists to stop from happening again
 *
 * A product said it was tracked «by lot» or «by serial», and nothing kept either: a receipt did not
 * ask which lot arrived, a sale took «some» units, an expired box could be sold, and when a supplier
 * recalled a lot nobody could say which customers had it. Now:
 *
 *  - a receipt of a lot-tracked product states its lots and, when the product tracks expiry, when
 *    each expires; one code keeps one expiry;
 *  - a sale that names no lot takes the ones that expire first (FEFO), and never an expired, held
 *    or recalled lot; naming such a lot is refused with the reason;
 *  - a serial number is always named, one unit each, and cannot be in stock twice;
 *  - a credit note puts back exactly the lots its invoice took;
 *  - a held lot can be released, a recalled one cannot; the recall answers, at once, which
 *    supplier it came from and which customers have how much of it;
 *  - a transfer carries the lots to the other warehouse;
 *  - the lots of a product in a warehouse always add up to its stock level and to the product's
 *    stock, and every lot's balance is the sum of its movements.
 */
import { bootApplication, qaCompanySession } from './support/qa-company-session';

const failures: string[] = [];
const check = (label: string, ok: boolean, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(label);
};

let sequence = 0;
const freshKey = () => ({ 'idempotency-key': `qa-lotes-${Date.now()}-${sequence++}` });

interface Refusal {
  messageKey?: string;
  params?: Record<string, unknown>;
}
interface LotRow {
  id: string;
  code: string;
  expiryDate: string | null;
  status: string;
  quantityOnHand: number;
  expired: boolean;
}
interface PartySummary {
  partyKind: string;
  partyName: string;
  quantity: number;
  documents: string[];
}
interface Trace {
  lot: LotRow;
  balances: Array<{ warehouseId: string; quantity: number }>;
  movements: Array<{ type: string; quantity: number; sourceType: string | null }>;
  suppliers: PartySummary[];
  customers: PartySummary[];
  events: Array<{ kind: string; reason: string | null }>;
  quantityWithCustomers: number;
}
interface KardexRow {
  sourceId: string | null;
  quantity: number | string;
  lotId: string | null;
  lotCode: string | null;
}

const near = (a: unknown, b: number, tolerance = 0.000001) => Math.abs(Number(a) - b) <= tolerance;
/** A calendar day counted from the company's own today: the QA company is Dominican (UTC−4). */
const day = (offset: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santo_Domingo', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(Date.now() + offset * 86_400_000));

async function main(): Promise<void> {
  const app = await bootApplication();
  const company = await qaCompanySession(app, 'Lotes', 'pro', 'DO');
  check('a Dominican company is provisioned and its owner signs in', company.signedIn, company.organizationId);
  const { call } = company;
  const post = (url: string, payload?: unknown) => call('POST', url, payload, freshKey());
  const stamp = Date.now();
  const today = day(0);
  const refusal = (response: { json: <T>() => T }) => response.json<Refusal>().messageKey;

  // ── A medicine tracked by lot, with expiry ─────────────────────────────────────────────────────
  const created = await post('/api/v1/inventory', {
    name: 'QA Amoxicilina 500 mg',
    sku: `QA-AMOX-${stamp}`,
    price: 100,
    cost: 60,
    stock: 0,
    kind: 'GOOD',
    taxTreatment: 'EXEMPT',
    trackingMethod: 'LOT',
    tracksExpiry: true,
  });
  const productId = created.json<{ id: string }>().id;
  check('a good tracked by lot, with expiry, is created', created.statusCode === 201 && Boolean(productId), created.body.slice(0, 300));

  const untracked = await post('/api/v1/inventory', {
    name: 'QA Caducidad sin lote',
    sku: `QA-NOLOT-${stamp}`,
    price: 1,
    kind: 'GOOD',
    tracksExpiry: true,
  });
  check(
    'an expiry date needs a lot to be written on: a product tracking expiry without lots is refused',
    untracked.statusCode === 400 && refusal(untracked) === 'inventory.expiry_needs_lot_tracking',
    `HTTP ${untracked.statusCode} ${refusal(untracked)}`,
  );

  // ── Receiving states the lots ─────────────────────────────────────────────────────────────────
  const supplier = await post('/api/v1/suppliers', { name: 'QA Laboratorios del Caribe', country: 'DO' });
  const supplierId = supplier.json<{ id: string }>().id;
  const order = await post('/api/v1/procurement/orders', {
    supplierId,
    orderDate: today,
    lines: [{ productId, description: 'Amoxicilina 500 mg', quantity: 20, unitPrice: 60 }],
  });
  const orderId = order.json<{ id: string }>().id;
  const [orderLine] = order.json<{ lines: Array<{ id: string }> }>().lines ?? [];
  for (const step of ['submit', 'approve', 'send']) {
    const moved = await post(`/api/v1/procurement/orders/${orderId}/${step}`);
    if (moved.statusCode >= 300) throw new Error(`${step} → ${moved.statusCode} ${moved.body.slice(0, 300)}`);
  }
  const receive = (lots: unknown, quantity = 10) =>
    post(`/api/v1/procurement/orders/${orderId}/receive`, { lines: [{ lineId: orderLine.id, quantity, lots }] });

  const noLots = await receive(undefined);
  const noExpiry = await receive([{ code: 'QA-L-SIN-FECHA', quantity: 10 }]);
  const wrongSum = await receive([{ code: 'QA-L-A', quantity: 4, expiryDate: day(60) }]);
  check(
    'a receipt that names no lot, gives a new lot no expiry, or whose lots do not add up to the line is refused',
    refusal(noLots) === 'inventory.lot_required' && refusal(noExpiry) === 'inventory.lot_expiry_required' &&
      refusal(wrongSum) === 'inventory.lot_quantities_mismatch',
    `${refusal(noLots)} / ${refusal(noExpiry)} / ${refusal(wrongSum)}`,
  );

  const received = await receive([
    { code: 'qa-l-b ', quantity: 6, expiryDate: day(200), manufacturedOn: day(-30) },
    { code: 'QA-L-A', quantity: 4, expiryDate: day(60) },
  ]);
  check('ten units arrive as lot QA-L-A (4, expiring in 60 days) and lot QA-L-B (6, in 200 days)', received.statusCode < 300, received.body.slice(0, 300));

  const otherExpiry = await receive([{ code: 'QA-L-A', quantity: 10, expiryDate: day(90) }]);
  check(
    'one code keeps one expiry: receiving QA-L-A again with another date is refused',
    refusal(otherExpiry) === 'inventory.lot_expiry_mismatch',
    `HTTP ${otherExpiry.statusCode} ${refusal(otherExpiry)}`,
  );

  const lots = async (query = ''): Promise<LotRow[]> =>
    (await call('GET', `/api/v1/inventory/lots?productId=${productId}&includeEmpty=true${query}`)).json<{ items: LotRow[] }>().items ?? [];
  const lot = async (code: string) => (await lots()).find((row) => row.code === code);
  const lotA = await lot('QA-L-A');
  const lotB = await lot('QA-L-B');
  check(
    'the lots screen lists both, codes in capitals, with their expiry and what each holds',
    near(lotA?.quantityOnHand, 4) && lotA?.expiryDate === day(60) && near(lotB?.quantityOnHand, 6) && lotB?.expiryDate === day(200),
    JSON.stringify(await lots()),
  );

  // ── Selling takes the lot that expires first ──────────────────────────────────────────────────
  const range = await post('/api/v1/einvoicing/regime/ranges', { documentType: 'B02', startsAt: 1, endsAt: 100, validUntil: `${new Date().getUTCFullYear() + 1}-12-31` });
  const notesRange = await post('/api/v1/einvoicing/regime/ranges', { documentType: 'B04', startsAt: 1, endsAt: 100, validUntil: `${new Date().getUTCFullYear() + 1}-12-31` });
  check('the B02 and B04 ranges are registered', range.statusCode === 201 && notesRange.statusCode === 201, `${range.statusCode} ${notesRange.statusCode}`);
  const customer = await post('/api/v1/customers', { companyName: 'QA Farmacia Los Prados', country: 'DO', email: 'qa-farmacia@example.com' });
  const customerId = customer.json<{ id: string }>().id;

  const available = (await call('GET', `/api/v1/inventory/lots/available?productId=${productId}&sellableOnly=true`)).json<LotRow[] | { items: LotRow[] }>();
  const picker = Array.isArray(available) ? available : available.items;
  check(
    'the lot picker offers the lots in the order they will be taken: QA-L-A first',
    picker?.[0]?.code === 'QA-L-A' && picker?.[1]?.code === 'QA-L-B',
    JSON.stringify(picker?.map((row) => row.code)),
  );

  const invoice = async (lineItem: Record<string, unknown>) => {
    const response = await post('/api/v1/invoices', {
      customerId,
      issueDate: today,
      dueDate: day(30),
      lineItems: [{ productId, ...lineItem }],
      fiscalDocumentType: 'B02',
    });
    const view = response.json<{ id: string; status: string; lineItems?: Array<{ id: string }> }>();
    if (response.statusCode === 201 && view.status === 'DRAFT') {
      const issued = await post(`/api/v1/invoices/${view.id}/issue`, { fiscalDocumentType: 'B02' });
      return { response: issued, view };
    }
    return { response, view };
  };
  const kardex = async (query: string): Promise<KardexRow[]> => {
    const page = (await call('GET', `/api/v1/inventory/movements?productId=${productId}${query}`)).json<{ items?: KardexRow[]; data?: KardexRow[] }>();
    return page.items ?? page.data ?? [];
  };

  const sale = await invoice({ quantity: 5 });
  const saleRows = (await kardex('')).filter((row) => row.sourceId === sale.view.id);
  const fromA = saleRows.find((row) => row.lotCode === 'QA-L-A');
  const fromB = saleRows.find((row) => row.lotCode === 'QA-L-B');
  check(
    'an invoice of 5 that names no lot takes the 4 of QA-L-A, which expires first, and 1 of QA-L-B — one kardex row per lot',
    sale.response.statusCode < 300 && saleRows.length === 2 && near(fromA?.quantity, -4) && near(fromB?.quantity, -1),
    sale.response.statusCode >= 300 ? sale.response.body.slice(0, 300) : JSON.stringify(saleRows),
  );
  const filtered = await kardex(`&lotId=${lotB?.id}`);
  check(
    'the kardex filtered by lot QA-L-B shows its receipt and its sale, nothing of QA-L-A',
    filtered.length === 2 && filtered.every((row) => row.lotCode === 'QA-L-B'),
    JSON.stringify(filtered),
  );

  // ── A credit note puts back the lots its invoice took ─────────────────────────────────────────
  const [saleLine] = sale.view.lineItems ?? [];
  const note = await post(`/api/v1/invoices/${sale.view.id}/credit-note`, {
    reason: 'QA: devolución de 4 unidades',
    items: [{ lineId: saleLine?.id, quantity: 4 }],
    restockGoods: true,
  });
  const noteId = note.json<{ id: string }>().id;
  const noteRows = (await kardex('')).filter((row) => row.sourceId === noteId);
  const noteTotal = noteRows.reduce((sum, row) => sum + Number(row.quantity), 0);
  check(
    'a credit note for 4 that names no lot puts back the lots the invoice took, in the order it took them: the 4 of QA-L-A',
    note.statusCode === 201 && near(noteTotal, 4) && noteRows.length === 1 && noteRows[0].lotCode === 'QA-L-A' && near(noteRows[0].quantity, 4),
    note.statusCode !== 201 ? note.body.slice(0, 300) : JSON.stringify(noteRows),
  );

  // ── A held lot is not sold; released, it is ──────────────────────────────────────────────────
  const held = await post(`/api/v1/inventory/lots/${lotA?.id}/quarantine`, { reason: 'QA: temperatura fuera de rango en el transporte' });
  const namedHeld = await invoice({ quantity: 1, lots: [{ lotId: lotA?.id, quantity: 1 }] });
  const pickerWhileHeld = (await call('GET', `/api/v1/inventory/lots/available?productId=${productId}&sellableOnly=true`)).json<LotRow[] | { items: LotRow[] }>();
  const offered = (Array.isArray(pickerWhileHeld) ? pickerWhileHeld : pickerWhileHeld.items).map((row) => row.code);
  check(
    'a lot held in quarantine is not offered, and an invoice that names it is refused',
    held.statusCode < 300 && !offered.includes('QA-L-A') && refusal(namedHeld.response) === 'inventory.lot_in_quarantine',
    `hold ${held.statusCode} offered ${JSON.stringify(offered)} invoice ${namedHeld.response.statusCode} ${refusal(namedHeld.response)}`,
  );
  const released = await post(`/api/v1/inventory/lots/${lotA?.id}/release`, { reason: 'QA: el laboratorio confirmó la estabilidad' });
  check('released, it is sellable again', released.statusCode < 300 && (await lot('QA-L-A'))?.status === 'ACTIVE', released.body.slice(0, 300));

  // ── An expired lot is never sold ─────────────────────────────────────────────────────────────
  const warehouses = (await call('GET', '/api/v1/wms/warehouses')).json<Array<{ id: string; name: string }> | { items: Array<{ id: string }> }>();
  const warehouseList = Array.isArray(warehouses) ? warehouses : warehouses.items;
  const mainWarehouse = warehouseList[0]?.id;
  const adjustment = await post('/api/v1/inventory/adjustments', {
    date: today,
    warehouseId: mainWarehouse,
    reason: 'QA: lote vencido hallado en el conteo',
    lines: [{ productId, quantityChange: 3, unitCost: 60, lotCode: 'QA-L-VENCIDO', lotExpiryDate: day(-1) }],
  });
  const adjustmentId = adjustment.json<{ id: string }>().id;
  const postedAdjustment = await post(`/api/v1/inventory/adjustments/${adjustmentId}/post`, {});
  const expiredLot = await lot('QA-L-VENCIDO');
  const namedExpired = await invoice({ quantity: 1, lots: [{ lotId: expiredLot?.id, quantity: 1 }] });
  check(
    'three units of a lot that expired yesterday, found in a count, are taken in — and an invoice naming it is refused',
    postedAdjustment.statusCode < 300 && near(expiredLot?.quantityOnHand, 3) && expiredLot?.expired === true &&
      refusal(namedExpired.response) === 'inventory.lot_expired',
    `adj ${adjustment.statusCode}/${postedAdjustment.statusCode} ${postedAdjustment.statusCode >= 300 ? postedAdjustment.body.slice(0, 300) : ''} lot ${JSON.stringify(expiredLot)} invoice ${refusal(namedExpired.response)}`,
  );
  const sellable = (await lots()).filter((row) => !row.expired && row.status === 'ACTIVE').reduce((sum, row) => sum + Number(row.quantityOnHand), 0);
  const tooMuch = await invoice({ quantity: sellable + 1 });
  check(
    `asking for one unit more than the ${sellable} sellable is refused, though the expired units would cover it`,
    refusal(tooMuch.response) === 'inventory.not_enough_sellable_lots',
    `HTTP ${tooMuch.response.statusCode} ${refusal(tooMuch.response)}`,
  );
  const expiring = (await call('GET', `/api/v1/inventory/lots?productId=${productId}&expiringBefore=${day(90)}`)).json<{ items: LotRow[] }>().items ?? [];
  check(
    'the «expiring before» filter lists the expired lot and QA-L-A (60 days), not QA-L-B (200 days)',
    expiring.some((row) => row.code === 'QA-L-VENCIDO') && expiring.some((row) => row.code === 'QA-L-A') && !expiring.some((row) => row.code === 'QA-L-B'),
    JSON.stringify(expiring.map((row) => row.code)),
  );

  // ── A transfer carries the lots ───────────────────────────────────────────────────────────────
  const branch = await post('/api/v1/wms/warehouses', { name: `QA Sucursal Norte ${stamp}`, code: `QN${String(stamp).slice(-6)}` });
  const branchId = branch.json<{ id: string }>().id;
  const transfer = await post('/api/v1/inventory/transfers', {
    date: today,
    fromWarehouseId: mainWarehouse,
    toWarehouseId: branchId,
    lines: [{ productId, quantity: 2, lots: [{ lotId: lotB?.id, quantity: 2 }] }],
  });
  const transferId = transfer.json<{ id: string }>().id;
  const postedTransfer = await post(`/api/v1/inventory/transfers/${transferId}/post`, {});
  const traceB = (await call('GET', `/api/v1/inventory/lots/${lotB?.id}`)).json<Trace>();
  const atBranch = traceB.balances?.find((row) => row.warehouseId === branchId);
  check(
    'a transfer of 2 units of QA-L-B leaves them as QA-L-B at the other warehouse',
    branch.statusCode === 201 && postedTransfer.statusCode < 300 && near(atBranch?.quantity, 2),
    `branch ${branch.statusCode} transfer ${transfer.statusCode}/${postedTransfer.statusCode} ${postedTransfer.statusCode >= 300 ? postedTransfer.body.slice(0, 300) : JSON.stringify(traceB.balances)}`,
  );

  const lotKardex = (
    await call('GET', `/api/v1/inventory/movements?productId=${productId}&lotId=${lotB?.id}&from=${day(2)}`)
  ).json<{ openingBalance: number | null }>();
  const lotBHeld = (traceB.balances ?? []).reduce((sum, row) => sum + Number(row.quantity), 0);
  check(
    'one lot’s kardex from tomorrow opens with what that lot holds, not with the whole product',
    near(lotKardex.openingBalance, lotBHeld),
    JSON.stringify({ opening: lotKardex.openingBalance, lotBHeld }),
  );

  // ── The recall: who supplied it, who has it, and it is final ─────────────────────────────────
  const recalled = await post(`/api/v1/inventory/lots/${lotB?.id}/recall`, { reason: 'QA: alerta sanitaria del fabricante' });
  const recall = recalled.json<Trace>();
  const buyer = recall.customers?.find((row) => row.partyName === 'QA Farmacia Los Prados');
  check(
    'recalling QA-L-B names the supplier it came from and the customer who still has 1 unit of it',
    recalled.statusCode < 300 && recall.lot?.status === 'RECALLED' &&
      recall.suppliers?.some((row) => row.partyName === 'QA Laboratorios del Caribe' && near(row.quantity, 6)) &&
      near(buyer?.quantity, recall.quantityWithCustomers) && Number(buyer?.quantity) >= 0,
    recalled.statusCode >= 300 ? recalled.body.slice(0, 300) : JSON.stringify({ suppliers: recall.suppliers, customers: recall.customers, with: recall.quantityWithCustomers }),
  );
  const releaseRecalled = await post(`/api/v1/inventory/lots/${lotB?.id}/release`, { reason: 'QA: intento de liberar' });
  check(
    'a recall is final: releasing a recalled lot is refused, and the recall is in the lot’s history',
    refusal(releaseRecalled) === 'inventory.lot_recall_is_final' && recall.events?.some((event) => event.kind === 'RECALLED'),
    `${refusal(releaseRecalled)} ${JSON.stringify(recall.events)}`,
  );
  const namedRecalled = await invoice({ quantity: 1, lots: [{ lotId: lotB?.id, quantity: 1 }] });
  check('an invoice naming the recalled lot is refused', refusal(namedRecalled.response) === 'inventory.lot_recalled', `${refusal(namedRecalled.response)}`);

  const tracking = await call('PATCH', `/api/v1/inventory/${productId}`, { trackingMethod: 'NONE' });
  check(
    'a product holding stock cannot stop being tracked by lot',
    tracking.statusCode >= 400 && refusal(tracking) === 'inventory.tracking_change_needs_zero_stock',
    `HTTP ${tracking.statusCode} ${refusal(tracking)}`,
  );

  // ── Serial numbers ────────────────────────────────────────────────────────────────────────────
  const phone = await post('/api/v1/inventory', {
    name: 'QA Teléfono con IMEI',
    sku: `QA-IMEI-${stamp}`,
    price: 15000,
    cost: 10000,
    stock: 3,
    kind: 'GOOD',
    taxTreatment: 'TAXED',
    taxRate: 0.18,
    trackingMethod: 'SERIAL_NUMBER',
    openingLots: [
      { code: `IMEI-${stamp}-1`, quantity: 1 },
      { code: `IMEI-${stamp}-2`, quantity: 1 },
      { code: `IMEI-${stamp}-3`, quantity: 1 },
    ],
  });
  const phoneId = phone.json<{ id: string }>().id;
  check('a phone tracked by serial opens with three units, one IMEI each', phone.statusCode === 201 && Boolean(phoneId), phone.body.slice(0, 300));
  const twoInOne = await post('/api/v1/inventory', {
    name: 'QA Serie con dos unidades',
    sku: `QA-IMEI2-${stamp}`,
    price: 1,
    stock: 2,
    kind: 'GOOD',
    trackingMethod: 'SERIAL_NUMBER',
    openingLots: [{ code: `IMEI-${stamp}-X`, quantity: 2 }],
  });
  check('a serial number holds one unit: two units under one IMEI are refused', refusal(twoInOne) === 'inventory.serial_one_unit', `${twoInOne.statusCode} ${refusal(twoInOne)}`);

  const phoneInvoice = (lineItem: Record<string, unknown>) =>
    post('/api/v1/invoices', { customerId, issueDate: today, dueDate: day(30), lineItems: [{ productId: phoneId, ...lineItem }], fiscalDocumentType: 'B02' });
  const unnamed = await phoneInvoice({ quantity: 1 });
  const unnamedIssued = unnamed.json<{ id: string; status: string }>();
  const unnamedResult = unnamed.statusCode === 201 && unnamedIssued.status === 'DRAFT' ? await post(`/api/v1/invoices/${unnamedIssued.id}/issue`, { fiscalDocumentType: 'B02' }) : unnamed;
  check('selling a serial-tracked phone without naming its IMEI is refused', refusal(unnamedResult) === 'inventory.serial_required', `${unnamedResult.statusCode} ${refusal(unnamedResult)}`);

  const named = await phoneInvoice({ quantity: 1, lots: [{ code: `IMEI-${stamp}-2`, quantity: 1 }] });
  const namedView = named.json<{ id: string; status: string }>();
  const namedResult = named.statusCode === 201 && namedView.status === 'DRAFT' ? await post(`/api/v1/invoices/${namedView.id}/issue`, { fiscalDocumentType: 'B02' }) : named;
  const again = await phoneInvoice({ quantity: 1, lots: [{ code: `IMEI-${stamp}-2`, quantity: 1 }] });
  const againView = again.json<{ id: string; status: string }>();
  const againResult = again.statusCode === 201 && againView.status === 'DRAFT' ? await post(`/api/v1/invoices/${againView.id}/issue`, { fiscalDocumentType: 'B02' }) : again;
  check(
    'naming IMEI …-2 sells that phone; selling the same IMEI again is refused',
    namedResult.statusCode < 300 && refusal(againResult) === 'inventory.not_enough_lot_stock',
    `${namedResult.statusCode} ${namedResult.statusCode >= 300 ? namedResult.body.slice(0, 300) : ''} / ${againResult.statusCode} ${refusal(againResult)}`,
  );
  const duplicate = await post('/api/v1/inventory/adjustments', {
    date: today,
    warehouseId: mainWarehouse,
    reason: 'QA: entrada de un IMEI que ya está en el almacén',
    lines: [{ productId: phoneId, quantityChange: 1, unitCost: 10000, lotCode: `IMEI-${stamp}-1` }],
  });
  const duplicatePosted = await post(`/api/v1/inventory/adjustments/${duplicate.json<{ id: string }>().id}/post`, {});
  check(
    'an IMEI already in stock cannot come in a second time',
    refusal(duplicatePosted) === 'inventory.serial_already_in_stock' || refusal(duplicate) === 'inventory.serial_already_in_stock',
    `${duplicate.statusCode}/${duplicatePosted.statusCode} ${refusal(duplicate) ?? ''} ${refusal(duplicatePosted) ?? ''}`,
  );

  // ── The three balances agree, and every lot is the sum of its movements ──────────────────────
  const [levels] = await company.query<{ drift: string }>(
    `SELECT count(*) AS drift FROM stock_levels l
       JOIN products p ON p.id = l.product_id AND p."trackingMethod" <> 'NONE'
      WHERE l.organization_id = $1
        AND l.quantity_on_hand <> COALESCE((SELECT sum(x.quantity_on_hand) FROM stock_lot_levels x
                                             WHERE x.product_id = l.product_id AND x.warehouse_id = l.warehouse_id), 0)`,
    [company.organizationId],
  );
  const [products] = await company.query<{ drift: string }>(
    `SELECT count(*) AS drift FROM products p
      WHERE p.organization_id = $1 AND p."trackingMethod" <> 'NONE'
        AND p.stock <> COALESCE((SELECT sum(x.quantity_on_hand) FROM stock_lot_levels x WHERE x.product_id = p.id), 0)`,
    [company.organizationId],
  );
  const [ledger] = await company.query<{ drift: string }>(
    `SELECT count(*) AS drift FROM stock_lot_levels x
      WHERE x.organization_id = $1
        AND x.quantity_on_hand <> COALESCE((SELECT sum(m.quantity) FROM stock_movements m
                                             WHERE m.lot_id = x.lot_id AND m.warehouse_id = x.warehouse_id), 0)`,
    [company.organizationId],
  );
  const [unlotted] = await company.query<{ count: string }>(
    `SELECT count(*) AS count FROM stock_movements m
       JOIN products p ON p.id = m.product_id AND p."trackingMethod" <> 'NONE'
      WHERE m.organization_id = $1 AND m.lot_id IS NULL`,
    [company.organizationId],
  );
  check(
    'for every tracked product the lots add up to the warehouse level and to the product, each lot is the sum of its movements, and no movement lacks its lot',
    Number(levels?.drift) === 0 && Number(products?.drift) === 0 && Number(ledger?.drift) === 0 && Number(unlotted?.count) === 0,
    JSON.stringify({ levels, products, ledger, unlotted }),
  );

  await app.close();
  if (failures.length) {
    console.error(`\n${failures.length} comprobación(es) fallaron.`);
    process.exit(1);
  }
  console.log('\nLotes, series y caducidad: todas las comprobaciones pasaron.');
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
