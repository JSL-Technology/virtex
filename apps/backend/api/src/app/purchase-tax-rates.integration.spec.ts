import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import { PurchaseOrderStatus } from '@virtex/shared/types';
import { createTestOrganization, describeWithDb, dropTestOrganization, openTestDataSource, stateTestBooksCurrency } from './common/database/testing/integration-db';
import { CopilotToolRegistry, type CopilotDraftTool, type CopilotToolContext } from './contracts/copilot/copilot-tools.contract';
import { testExchangeRateResolver } from './currencies/exchange-rate-resolver.testing';
import { BUSINESS_EVENTS } from './contracts/business-events/business-events.contract';
import { Product } from './inventory/entities/product.entity';
import { unitConversionsFor } from './inventory/contracts/unit-conversion.testing';
import { AfterCommitService } from './shared/after-commit/after-commit.service';
import { Supplier } from './suppliers/entities/supplier.entity';
import { PurchaseOrder } from './procurement/entities/purchase-order.entity';
import { PurchaseRequisition } from './procurement/entities/purchase-requisition.entity';
import { PurchaseAgreementsService } from './procurement/purchase-agreements.service';
import { PurchaseOrdersService } from './procurement/purchase-orders.service';
import { ProcurementCopilotTools } from './procurement/procurement.copilot-tools';
import { ProcurementService } from './procurement/procurement.service';
import { RfqsService } from './procurement/rfqs.service';

/**
 * What a purchase is taxed at, whoever writes it: a person, a quotation, an agreement, a requisition
 * or the assistant (audit of 27-dic-2026, FU-44).
 */
describeWithDb('the tax of a purchase', () => {
  let ds: DataSource;
  let organizationId: string;
  let requisitions: ProcurementService;
  let orders: PurchaseOrdersService;
  let rfqs: RfqsService;
  let agreements: PurchaseAgreementsService;
  let tools: Map<string, CopilotDraftTool>;
  let local: string;
  let abroad: string;
  const announced: unknown[] = [];
  const BUYER = '55555555-5555-4555-8555-555555555555';
  const APPROVER = '66666666-6666-4666-8666-666666666666';
  const iso = (days: number) => new Date(Date.now() + days * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'America/Santo_Domingo' });

  beforeAll(async () => {
    ds = await openTestDataSource();
    const events = new EventEmitter2();
    events.on(BUSINESS_EVENTS.PURCHASE_ORDER_CREATED.name, (payload) => announced.push(payload));
    const afterCommit = new AfterCommitService(ds);
    afterCommit.onModuleInit();
    requisitions = new ProcurementService(ds.getRepository(PurchaseRequisition), ds, unitConversionsFor(ds), events);
    orders = new PurchaseOrdersService(ds.getRepository(PurchaseOrder), ds, requisitions, {} as never, unitConversionsFor(ds), testExchangeRateResolver(ds), events, afterCommit);
    rfqs = new RfqsService(ds, orders, requisitions);
    agreements = new PurchaseAgreementsService(ds, orders);
    tools = new Map();
    const registry = { register: (...all: CopilotDraftTool[]) => all.forEach((tool) => tools.set(tool.name, tool)) } as unknown as CopilotToolRegistry;
    new ProcurementCopilotTools(registry, orders, ds).onModuleInit();
  });

  beforeEach(async () => {
    organizationId = await createTestOrganization(ds, 'QA-purchase-tax');
    await inMarket('DO', 'DOP');
    local = await supplier('QA Papelera', 'DO');
    abroad = await supplier('QA Paper Mill', 'US');
    announced.length = 0;
  });

  afterEach(async () => {
    await ds.query(`DELETE FROM organizations WHERE id = $1`, [organizationId]);
  });
  afterAll(async () => {
    await dropTestOrganization(ds, organizationId);
  });

  const inMarket = async (country: string, currency: string) => {
    await ds.query(`UPDATE organizations SET country = $2 WHERE id = $1`, [organizationId, country]);
    await stateTestBooksCurrency(ds, organizationId, currency);
    await ds.query(`UPDATE organization_settings SET base_currency = $2 WHERE organization_id = $1`, [organizationId, currency]);
  };
  const supplier = async (name: string, country: string) => (await ds.getRepository(Supplier).save({ organizationId, name, country })).id;
  const product = async (name: string, own: Partial<Product> = {}) =>
    (await ds.getRepository(Product).save({ organizationId, name, price: 0, cost: 0, kind: 'SERVICE', taxTreatment: 'TAXED', ...own } as never as Product)).id;
  const line = (over: object = {}) => ({ description: 'Resma', quantity: 10, unitPrice: 100, ...over });
  const order = (lines: object[], over: object = {}) => orders.create({ supplierId: local, lines, ...over } as never, organizationId, BUYER);
  const rates = (of: PurchaseOrder) => of.lines.map((one) => Number(one.taxRate));

  it('is the one its product has, or the general rate, when nobody states it', async () => {
    const reduced = await product('QA Yogur', { taxRate: 0.16 });
    const exempt = await product('QA Libro', { taxTreatment: 'EXEMPT' });
    const plain = await product('QA Resma');
    const made = await order([line(), line({ productId: plain }), line({ productId: reduced }), line({ productId: exempt })]);
    expect(rates(made)).toEqual([0.18, 0.18, 0.16, 0]);
    expect(made).toMatchObject({ subtotal: 4_000, taxTotal: 520, total: 4_520 });
  });

  it('is none from a supplier abroad, unless the document says one', async () => {
    const reduced = await product('QA Leche', { taxRate: 0.16 });
    expect(rates(await order([line(), line({ productId: reduced }), line({ taxRate: 0.18 })], { supplierId: abroad }))).toEqual([0, 0, 0.18]);
  });

  it('is one of those in force: any other is refused where it is typed', async () => {
    await expect(order([line({ taxRate: 0.17 })])).rejects.toMatchObject({ messageKey: 'invoices.tax_rate_rate_not_valid_country' });
    expect(rates(await order([line({ taxRate: 0 })]))).toEqual([0]);
    await expect(
      agreements.create({ title: 'Papel', supplierId: local, validFrom: iso(0), validTo: iso(30), lines: [{ description: 'Resma', unitPrice: 100, taxRate: 0.17 }] } as never, organizationId, BUYER),
    ).rejects.toMatchObject({ messageKey: 'invoices.tax_rate_rate_not_valid_country' });
  });

  it('offers the rates of the day, and says which one a line has when it states none', async () => {
    expect(await orders.taxRates(organizationId, { date: iso(0), supplierId: local })).toEqual({ taxRates: [0.18, 0.16, 0], usualTaxRate: 0.18 });
    expect(await orders.taxRates(organizationId, { date: iso(0) })).toMatchObject({ usualTaxRate: 0.18 });
    expect(await orders.taxRates(organizationId, { date: iso(0), supplierId: abroad })).toMatchObject({ usualTaxRate: 0 });
    await inMarket('US', 'USD');
    // Each state has its own: there is no list, and the company has not said its rate.
    expect(await orders.taxRates(organizationId, { date: iso(0) })).toEqual({ taxRates: [], usualTaxRate: null });
  });

  it('has no cents in a currency without them', async () => {
    await inMarket('CL', 'CLP');
    const made = await order([line({ quantity: 1, unitPrice: 990 }), line({ quantity: 0.355, unitPrice: 4_990 })], { supplierId: await supplier('QA Papelera de Santiago', 'CL') });
    expect(made).toMatchObject({ currencyCode: 'CLP', subtotal: 2_761, taxTotal: 524, total: 3_285 });
  });

  it('follows the order when its supplier, its day or its currency is another', async () => {
    const made = await order([line({ quantity: 1, unitPrice: 990.55 })]);
    expect(made).toMatchObject({ subtotal: 990.55, taxTotal: 178.3 });
    expect(await orders.update(made.id, { currencyCode: 'CLP' }, organizationId)).toMatchObject({ subtotal: 991, taxTotal: 178, total: 1_169 });
  });

  describe('of what comes from another document', () => {
    it('is counted when a requisition becomes an order, which is announced', async () => {
      const requisition = await approved();
      const made = await orders.createFromRequisition(requisition.id, local, organizationId, BUYER);
      expect(made).toMatchObject({ requisitionId: requisition.id, subtotal: 1_000, taxTotal: 180, total: 1_180 });
      expect(announced).toEqual([expect.objectContaining({ purchaseOrderId: made.id, total: 1_180 })]);
    });

    it('leaves one order when two people convert the same requisition at once', async () => {
      const requisition = await approved();
      const attempts = await Promise.allSettled([local, abroad].map((supplierId) => orders.createFromRequisition(requisition.id, supplierId, organizationId, BUYER)));
      expect(attempts.map((one) => one.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(await ds.getRepository(PurchaseOrder).countBy({ organizationId })).toBe(1);
      expect(announced).toHaveLength(1);
    });

    it('gives way to the law of the order, when the quotation was made with another', async () => {
      const rfq = await rfqs.create({ title: 'Papel', supplierIds: [local], lines: [{ description: 'Resma', quantity: 10 }] } as never, organizationId, BUYER);
      await rfqs.send(rfq.id, organizationId);
      const quote = await rfqs.recordQuote(rfq.id, { supplierId: local, validUntil: iso(30), lines: [{ rfqLineId: rfq.lines[0].id, unitPrice: 100, taxRate: 0.18 }] }, organizationId);
      await ds.query(`UPDATE supplier_quote_lines SET tax_rate = 0.17 WHERE quote_id = $1`, [quote.id]);
      const made = await rfqs.award(rfq.id, { quoteId: quote.id }, organizationId, APPROVER);
      expect(rates(made)).toEqual([0.18]);
      expect(announced).toHaveLength(1);
    });

    const approved = async () => {
      const requisition = await requisitions.create({ lines: [{ description: 'Resma', quantity: 10, estimatedUnitPrice: 100 }] }, organizationId, BUYER);
      await requisitions.submit(requisition.id, organizationId);
      return requisitions.approve(requisition.id, organizationId, APPROVER);
    };
  });

  it('is in what the assistant proposes, as the order will have it once confirmed', async () => {
    const tool = tools.get('draft_purchase_order')!;
    const ctx = { organizationId, user: { id: BUYER } } as CopilotToolContext;
    const proposal = await tool.propose(ctx, { supplier_id: local, lines: [{ description: 'Resma', quantity: 3, unit_price: 33.33 }] });
    expect(proposal.preview).toMatchObject({ currency: 'DOP', subtotal: 99.99, tax: 18, total: 117.99, lines: [{ description: 'Resma', quantity: 3, subtotal: 99.99 }] });
    const { id } = await tool.commit(ctx, proposal.input ?? {});
    expect(await orders.findOne(id, organizationId)).toMatchObject({ status: PurchaseOrderStatus.DRAFT, subtotal: 99.99, taxTotal: 18, total: 117.99 });
  });
});
