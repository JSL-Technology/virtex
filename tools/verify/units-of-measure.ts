/**
 * Executable proof that a document line can be written in any unit the product converts to, and
 * that the warehouse, the kardex, the cost and the books all see it in the stock unit (audit
 * 2026-11-07, INV-14), over the real HTTP API of a freshly provisioned Dominican QA company. Run it
 * as `virtex_app` too: every write meets row-level security.
 *
 * ## What this exists to stop from happening again
 *
 * A product had one unit and nothing converted to it. A distributor that buys by the box of 24 and
 * sells by the piece had to pretend the box was 24 lines, or keep two products and move stock
 * between them by hand; a recipe that weighs flour in grams could not consume flour kept in kilos.
 * The unit on a line was a label: «10 CJ» received 10 pieces. Now:
 *
 *  - the catalogue knows how the units of one kind relate (1 LB = 0.45359237 KG), a company can add
 *    its own with an equivalence (a 50 kg sack), and a product can declare its packagings (1 CJ = 24);
 *  - a product names the unit it is bought and sold in; its lines start there and can be moved to
 *    any unit that converts — and only to one that does;
 *  - each line freezes the stock units one of its units holds, so the warehouse moves
 *    quantity × factor and the cost per stock unit is the line's cost ÷ factor;
 *  - the stock unit cannot change once anything has moved or been written in it.
 */
import { bootApplication, qaCompanySession } from './support/qa-company-session';

const failures: string[] = [];
const check = (label: string, ok: boolean, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(label);
};

let sequence = 0;
const freshKey = () => ({ 'idempotency-key': `qa-unidades-${Date.now()}-${sequence++}` });

interface Refusal {
  messageKey?: string;
  params?: Record<string, unknown>;
}
interface UnitRow {
  id: string;
  symbol: string;
  category: string;
  ratio: number | string | null;
  scope?: string;
}
interface ProductUnits {
  productId: string;
  stockUnit: string;
  purchaseUnit: string;
  salesUnit: string;
  units: Array<{ unitOfMeasure: string; factor: number }>;
}
interface StockRow {
  quantityOnHand: number;
  quantityReserved: number;
  quantityAvailable: number;
}
interface KardexRow {
  type: string;
  sourceType: string;
  sourceId: string;
  quantity: number | string;
  value: number | string;
}
interface OrderLine {
  id: string;
  unitOfMeasure: string;
  stockFactor: number | string;
  quantity: number | string;
  receivedQuantity: number | string;
}

const near = (a: unknown, b: number, tolerance = 0.000001) => Math.abs(Number(a) - b) <= tolerance;

async function main(): Promise<void> {
  const app = await bootApplication();
  const company = await qaCompanySession(app, 'Unidades', 'pro', 'DO');
  check('a Dominican company is provisioned and its owner signs in', company.signedIn, company.organizationId);
  const { call } = company;
  const post = (url: string, payload?: unknown) => call('POST', url, payload, freshKey());
  const stamp = Date.now();
  // Dated on the company's own calendar, as the server validates them (`organizationToday`).
  const today = company.day(0);
  const inAMonth = company.day(30);

  // ── The catalogue relates the units of one kind ───────────────────────────────────────────────
  const catalogue = (await call('GET', '/api/v1/units-of-measure')).json<UnitRow[] | { items: UnitRow[] }>();
  const units = Array.isArray(catalogue) ? catalogue : catalogue.items;
  const unit = (symbol: string) => units.find((row) => row.symbol === symbol);
  check(
    'the catalogue states each unit against its kind’s reference: 1 LB = 0.45359237 KG, 1 G = 0.001 KG, 1 CJ has no fixed size',
    near(unit('LB')?.ratio, 0.45359237) && near(unit('G')?.ratio, 0.001) && near(unit('KG')?.ratio, 1) && unit('CJ')?.ratio == null,
    JSON.stringify({ LB: unit('LB')?.ratio, G: unit('G')?.ratio, CJ: unit('CJ')?.ratio }),
  );

  // ── A company unit with its equivalence: the 50 kg sack ───────────────────────────────────────
  const sackSymbol = `SC${String(stamp).slice(-6)}`;
  const sack = await post('/api/v1/units-of-measure/company', { symbol: sackSymbol, name: 'QA Saco de 50 kg', category: 'Weight', ratio: 50 });
  const sackId = sack.json<{ id: string }>().id;
  check('a company adds its own 50 kg sack, related to the kilogram', sack.statusCode === 201 && near(sack.json<UnitRow>().ratio, 50), sack.body.slice(0, 300));
  const resized = await call('PATCH', `/api/v1/units-of-measure/company/${sackId}`, { ratio: 45 });
  check('its equivalence can be corrected while nothing uses it', resized.statusCode === 200 && near(resized.json<UnitRow>().ratio, 45), resized.body.slice(0, 300));
  await call('PATCH', `/api/v1/units-of-measure/company/${sackId}`, { ratio: 50 });

  // ── A good stocked by the piece, bought by the box of 24 ──────────────────────────────────────
  const created = await post('/api/v1/inventory', {
    name: 'QA Refresco 355 ml',
    sku: `QA-REF-${stamp}`,
    price: 25,
    cost: 18,
    stock: 0,
    kind: 'GOOD',
    taxTreatment: 'TAXED',
    taxRate: 0.18,
    unitOfMeasure: 'UND',
    purchaseUnitOfMeasure: 'CJ',
    salesUnitOfMeasure: 'UND',
    unitConversions: [{ unitOfMeasure: 'CJ', factor: 24 }],
  });
  const productId = created.json<{ id: string }>().id;
  check('a good stocked by the piece declares the box of 24 and is bought by the box', created.statusCode === 201 && Boolean(productId), created.body.slice(0, 300));

  const options = (await call('GET', `/api/v1/inventory/${productId}/units`)).json<ProductUnits>();
  check(
    'its lines can be in UND (×1) or CJ (×24), and start in CJ on a purchase and in UND on a sale',
    options.stockUnit === 'UND' && options.purchaseUnit === 'CJ' && options.salesUnit === 'UND' &&
      options.units.some((row) => row.unitOfMeasure === 'CJ' && near(row.factor, 24)) &&
      options.units[0]?.unitOfMeasure === 'UND',
    JSON.stringify(options),
  );

  const badPackaging = await post('/api/v1/inventory', {
    name: 'QA Empaque inválido',
    sku: `QA-BAD-${stamp}`,
    price: 1,
    kind: 'GOOD',
    unitOfMeasure: 'UND',
    unitConversions: [{ unitOfMeasure: 'UND', factor: 6 }],
  });
  const badSales = await post('/api/v1/inventory', {
    name: 'QA Venta en kilos',
    sku: `QA-KG-${stamp}`,
    price: 1,
    kind: 'GOOD',
    unitOfMeasure: 'UND',
    salesUnitOfMeasure: 'KG',
  });
  check(
    'a packaging of the stock unit itself, or a sales unit that does not convert, is refused',
    badPackaging.statusCode === 400 && badPackaging.json<Refusal>().messageKey === 'uom.errors.packaging_is_stock_unit' &&
      badSales.statusCode === 400 && badSales.json<Refusal>().messageKey === 'uom.errors.sales_unit_does_not_convert',
    `${badPackaging.json<Refusal>().messageKey} / ${badSales.json<Refusal>().messageKey}`,
  );

  // ── Ten boxes at 480 arrive as 240 pieces at 20 ───────────────────────────────────────────────
  const supplier = await post('/api/v1/suppliers', { name: 'QA Distribuidora de Bebidas', country: 'DO' });
  const supplierId = supplier.json<{ id: string }>().id;
  check('a supplier is created', supplier.statusCode === 201 && Boolean(supplierId), supplier.body.slice(0, 300));

  const order = await post('/api/v1/procurement/orders', {
    supplierId,
    orderDate: today,
    lines: [{ productId, description: 'Refresco 355 ml, caja de 24', quantity: 10, unitPrice: 480, taxRate: 0.18 }],
  });
  const orderId = order.json<{ id: string }>().id;
  const [orderLine] = order.json<{ lines: OrderLine[] }>().lines ?? [];
  check(
    'a purchase order line with no unit takes the product’s purchase unit, and freezes its 24',
    order.statusCode === 201 && orderLine?.unitOfMeasure === 'CJ' && near(orderLine.stockFactor, 24),
    order.statusCode !== 201 ? order.body.slice(0, 300) : JSON.stringify(orderLine),
  );
  const wrongOrderUnit = await post('/api/v1/procurement/orders', {
    supplierId,
    orderDate: today,
    lines: [{ productId, description: 'Refresco en kilos', quantity: 1, unitPrice: 1, unitOfMeasure: 'KG' }],
  });
  check(
    'a purchase in kilos of a good kept by the piece is refused where it is typed',
    wrongOrderUnit.statusCode === 400 && wrongOrderUnit.json<Refusal>().messageKey === 'uom.errors.no_conversion',
    `HTTP ${wrongOrderUnit.statusCode} ${wrongOrderUnit.json<Refusal>().messageKey}`,
  );

  for (const step of ['submit', 'approve', 'send']) {
    const moved = await post(`/api/v1/procurement/orders/${orderId}/${step}`);
    if (moved.statusCode >= 300) throw new Error(`${step} → ${moved.statusCode} ${moved.body.slice(0, 300)}`);
  }
  const received = await post(`/api/v1/procurement/orders/${orderId}/receive`, { lines: [{ lineId: orderLine.id, quantity: 10 }] });
  check('the ten boxes are received', received.statusCode < 300, received.body.slice(0, 300));

  const stockRow = async (): Promise<StockRow | undefined> =>
    (await call('GET', `/api/v1/inventory/stock?productId=${productId}&includeZero=true`)).json<{ items: StockRow[] }>().items?.[0];
  const kardex = async (): Promise<KardexRow[]> => {
    const page = (await call('GET', `/api/v1/inventory/movements?productId=${productId}`)).json<{ items?: KardexRow[]; data?: KardexRow[] }>();
    return page.items ?? page.data ?? [];
  };
  const afterReceipt = await stockRow();
  const receiptRow = (await kardex()).find((row) => Number(row.quantity) > 0);
  const [costRow] = await company.query<{ cost: string }>('SELECT cost FROM products WHERE id = $1', [productId]);
  check(
    'the warehouse holds 240 pieces, the kardex moved 240 worth 4,800, and a piece costs 20',
    near(afterReceipt?.quantityOnHand, 240) && near(receiptRow?.quantity, 240) && near(receiptRow?.value, 4800, 0.01) && near(costRow?.cost, 20),
    JSON.stringify({ stock: afterReceipt, receiptRow, cost: costRow?.cost }),
  );

  // ── The stock unit is fixed once used ─────────────────────────────────────────────────────────
  const restock = await call('PATCH', `/api/v1/inventory/${productId}`, { unitOfMeasure: 'PAQ' });
  check(
    'the stock unit cannot change once goods moved in it',
    restock.statusCode === 400 && restock.json<Refusal>().messageKey === 'inventory.stock_unit_fixed_once_used',
    `HTTP ${restock.statusCode} ${restock.json<Refusal>().messageKey}`,
  );

  // ── Two boxes sold: 48 pieces leave, at the cost of two boxes ─────────────────────────────────
  const range = await post('/api/v1/einvoicing/regime/ranges', {
    documentType: 'B02',
    startsAt: 1,
    endsAt: 100,
    validUntil: `${new Date().getUTCFullYear() + 1}-12-31`,
  });
  check('the DGII-authorised B02 range is registered', range.statusCode === 201, range.statusCode !== 201 ? range.body.slice(0, 300) : '');
  const customer = await post('/api/v1/customers', { companyName: 'QA Colmado La Esquina', country: 'DO' });
  const customerId = customer.json<{ id: string }>().id;
  const invoice = await post('/api/v1/invoices', {
    customerId,
    issueDate: today,
    dueDate: inAMonth,
    lineItems: [{ productId, quantity: 2, unitOfMeasure: 'CJ' }],
    fiscalDocumentType: 'B02',
  });
  const invoiceView = invoice.json<{ id: string; status: string; lineItems?: Array<{ unitOfMeasure: string; stockFactor: number | string; price: number | string }> }>();
  const [invoiceLine] = invoiceView.lineItems ?? [];
  check(
    'an invoice line of 2 CJ freezes 24 and is priced at 24 × 25 = 600 a box',
    invoice.statusCode === 201 && invoiceLine?.unitOfMeasure === 'CJ' && near(invoiceLine.stockFactor, 24) && near(invoiceLine.price, 600, 0.01),
    invoice.statusCode !== 201 ? invoice.body.slice(0, 300) : JSON.stringify(invoiceLine),
  );
  // Written with its document type, it is issued at once; a draft is issued here.
  const issued = invoiceView.status === 'DRAFT' ? await post(`/api/v1/invoices/${invoiceView.id}/issue`, { fiscalDocumentType: 'B02' }) : invoice;
  const afterSale = await stockRow();
  const saleRow = (await kardex()).find((row) => row.sourceId === invoiceView.id && Number(row.quantity) < 0);
  check(
    'issuing it takes 48 pieces out of stock, valued at 48 × 20 = 960',
    issued.statusCode < 300 && near(afterSale?.quantityOnHand, 192) && near(saleRow?.quantity, -48) && near(Math.abs(Number(saleRow?.value)), 960, 0.01),
    issued.statusCode >= 300 ? issued.body.slice(0, 300) : JSON.stringify({ stock: afterSale, saleRow }),
  );

  // ── A quote in boxes sets pieces aside ────────────────────────────────────────────────────────
  const quote = await post('/api/v1/sales/quotes', {
    customerId,
    issueDate: today,
    expiryDate: inAMonth,
    lines: [{ productId, description: 'Refresco, caja de 24', quantity: 3, unitOfMeasure: 'CJ', unitPrice: 600 }],
  });
  const quoteId = quote.json<{ id: string }>().id;
  await post(`/api/v1/sales/quotes/${quoteId}/send`);
  const accepted = await post(`/api/v1/sales/quotes/${quoteId}/accept`);
  const afterQuote = await stockRow();
  check(
    'accepting a quote for 3 CJ sets 72 pieces aside',
    accepted.statusCode < 300 && near(afterQuote?.quantityReserved, 72) && near(afterQuote?.quantityAvailable, 120),
    accepted.statusCode >= 300 ? accepted.body.slice(0, 300) : JSON.stringify(afterQuote),
  );

  // ── A recipe in grams consumes flour kept in kilos ────────────────────────────────────────────
  const flour = await post('/api/v1/inventory', {
    name: 'QA Harina de trigo',
    sku: `QA-HAR-${stamp}`,
    price: 60,
    cost: 40,
    stock: 10,
    kind: 'GOOD',
    unitOfMeasure: 'KG',
  });
  const flourId = flour.json<{ id: string }>().id;
  const bread = await post('/api/v1/inventory', { name: 'QA Pan de agua', sku: `QA-PAN-${stamp}`, price: 10, cost: 0, stock: 0, kind: 'GOOD', unitOfMeasure: 'UND' });
  const breadId = bread.json<{ id: string }>().id;
  const gram = unit('G');
  const bom = await post('/api/v1/manufacturing/bills-of-materials', {
    name: `QA Receta de pan ${stamp}`,
    productId: breadId,
    isActive: true,
    items: [{ componentProductId: flourId, quantity: 250, unitOfMeasureId: gram?.id }],
  });
  const production = await post('/api/v1/manufacturing/orders', {
    orderNumber: `QA-OP-UNI-${stamp}`,
    productId: breadId,
    quantityPlanned: 4,
    billOfMaterialId: bom.json<{ id: string }>().id,
  });
  const productionId = production.json<{ id: string }>().id;
  const released = await post(`/api/v1/manufacturing/orders/${productionId}/release`);
  const output = await post(`/api/v1/manufacturing/orders/${productionId}/output`, { quantity: 4 });
  const flourStock = (await call('GET', `/api/v1/inventory/stock?productId=${flourId}&includeZero=true`)).json<{ items: StockRow[] }>().items?.[0];
  check(
    'four loaves at 250 g each take 1 kg of the flour kept in kilos',
    bom.statusCode === 201 && released.statusCode < 300 && output.statusCode < 300 && near(flourStock?.quantityOnHand, 9),
    `bom ${bom.statusCode} release ${released.statusCode} output ${output.statusCode} ${output.statusCode >= 300 ? output.body.slice(0, 300) : JSON.stringify(flourStock)}`,
  );

  // ── A company unit in use keeps its equivalence ───────────────────────────────────────────────
  const sackProduct = await post('/api/v1/inventory', {
    name: 'QA Azúcar a granel',
    sku: `QA-AZU-${stamp}`,
    price: 50,
    cost: 30,
    stock: 0,
    kind: 'GOOD',
    unitOfMeasure: 'KG',
    purchaseUnitOfMeasure: sackSymbol,
  });
  const sackOptions = (await call('GET', `/api/v1/inventory/${sackProduct.json<{ id: string }>().id}/units`)).json<ProductUnits>();
  const lockedSack = await call('PATCH', `/api/v1/units-of-measure/company/${sackId}`, { ratio: 40 });
  check(
    'sugar kept in kilos is bought by the company’s sack (×50), and the sack can no longer be resized',
    sackProduct.statusCode === 201 && sackOptions.units.some((row) => row.unitOfMeasure === sackSymbol && near(row.factor, 50)) &&
      lockedSack.statusCode === 409 && lockedSack.json<Refusal>().messageKey === 'uom.errors.ratio_fixed_in_use',
    `${sackProduct.statusCode} ${JSON.stringify(sackOptions.units)} / PATCH ${lockedSack.statusCode} ${lockedSack.json<Refusal>().messageKey}`,
  );

  await app.close();
  if (failures.length) {
    console.error(`\n${failures.length} comprobación(es) fallaron.`);
    process.exit(1);
  }
  console.log('\nUnidades de medida: todas las comprobaciones pasaron.');
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
