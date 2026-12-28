import { AfterCommitService } from '../shared/after-commit/after-commit.service';
import { testExchangeRateResolver } from '../currencies/exchange-rate-resolver.testing';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { unitConversionsFor } from '../inventory/contracts/unit-conversion.testing';
import { DataSource } from 'typeorm';
import { GoodsReceiptStatus, PurchaseOrderStatus, PurchaseRequisitionStatus, SupplierStatus } from '@virtex/shared/types';
import { Organization } from '../organizations/entities/organization.entity';
import { Supplier } from '../suppliers/entities/supplier.entity';
import { PurchaseRequisition } from './entities/purchase-requisition.entity';
import { PurchaseOrder } from './entities/purchase-order.entity';
import { ProcurementService } from './procurement.service';
import { PurchaseOrdersService } from './purchase-orders.service';
import { GoodsReceiptsService } from './goods-receipts.service';
import { stateTestBooksCurrency } from '../common/database/testing/integration-db';

/**
 * Purchasing.
 *
 * The screens showed seven documents invented in the browser — the same four orders and three
 * requisitions for every tenant of the product — and orders had no table at all. These tests are
 * about the two properties that replaced that: the documents are real and numbered by the server,
 * and the lifecycle is a lifecycle rather than a field anybody can set.
 */
const DB_AVAILABLE = Boolean(process.env['DB_HOST'] && process.env['DB_NAME']);
const describeWithDb = DB_AVAILABLE ? describe : describe.skip;

describeWithDb('purchasing', () => {
  jest.setTimeout(120_000);

  let dataSource: DataSource;
  let requisitions: ProcurementService;
  let orders: PurchaseOrdersService;
  let afterCommit: AfterCommitService;
  /**
   * The stock and ledger side of a receipt belongs to inventory (QA C-07) and has its own suite.
   * Here it is the port the order talks to, so what the order hands over can be asserted.
   */
  const goodsReceipts = {
    holdGoods: jest.fn(async () => undefined),
    receiveGoods: jest.fn(async (_m: unknown, _org: string, receipt: { lines: readonly unknown[] }) => ({
      journalEntryId: null,
      stocked: receipt.lines.map(() => false),
      lots: receipt.lines.map(() => []),
      warehouseId: null,
    })),
    returnGoods: jest.fn(async () => null),
    absorbReceivedCostDifferences: jest.fn(async (_m: unknown, _o: string, asked: readonly unknown[]) => asked.map(() => ({ absorbed: 0, units: 0 }))),
  };

  let organizationId: string;
  let supplierId: string;

  const REQUESTER = '55555555-5555-4555-8555-555555555555';
  const APPROVER = '66666666-6666-4666-8666-666666666666';

  beforeAll(async () => {
    dataSource = new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'],
      port: Number(process.env['DB_PORT'] ?? 5432),
      username: process.env['DB_USERNAME'],
      password: process.env['DB_PASSWORD'] || undefined,
      database: process.env['DB_NAME'],
      synchronize: false,
      logging: false,
      entities: [`${__dirname}/../**/*.entity.{js,ts}`],
    });
    await dataSource.initialize();

    requisitions = new ProcurementService(
      dataSource.getRepository(PurchaseRequisition),
      dataSource,
      unitConversionsFor(dataSource),
      new EventEmitter2(),
    );
    afterCommit = new AfterCommitService(dataSource);
    afterCommit.onModuleInit();
    orders = new PurchaseOrdersService(
      dataSource.getRepository(PurchaseOrder),
      dataSource,
      requisitions,
      goodsReceipts,
      unitConversionsFor(dataSource),
      testExchangeRateResolver(dataSource),
      new EventEmitter2(),
      afterCommit,
    );
  });

  afterAll(async () => {
    await dataSource?.destroy();
  });

  beforeEach(async () => {
    const org = await dataSource.getRepository(Organization).save(
      dataSource.getRepository(Organization).create({
        legalName: `PU ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timezone: 'America/Santo_Domingo',
      }),
    );
    organizationId = org.id;
    await stateTestBooksCurrency(dataSource, organizationId);

    const supplier = await dataSource.getRepository(Supplier).save(
      dataSource.getRepository(Supplier).create({ organizationId, name: 'OfiSuministros SRL' }),
    );
    supplierId = supplier.id;
  });

  const newRequisition = () =>
    requisitions.create(
      {
        notes: 'Reposición de papelería',
        lines: [
          { description: 'Resma de papel A4', quantity: 10, estimatedUnitPrice: 250 },
          { description: 'Tóner negro', quantity: 2, estimatedUnitPrice: 3_500 },
        ],
      },
      organizationId,
      REQUESTER,
    );

  describe('requisitions', () => {
    it('numbers itself and totals itself from its own lines', async () => {
      const requisition = await newRequisition();

      expect(requisition.number).toMatch(/^REQ-\d{4}-\d{6}$/);
      // 10 × 250 + 2 × 3,500. A total a client could set independently of what it is buying is a
      // number an approver signs that means nothing.
      expect(requisition.totalAmount).toBe(9_500);
      expect(requisition.lines).toHaveLength(2);
      expect(requisition.status).toBe(PurchaseRequisitionStatus.DRAFT);
    });

    it('gives consecutive numbers, not the id of whoever asked first', async () => {
      const first = await newRequisition();
      const second = await newRequisition();
      expect(Number(second.number.slice(-6))).toBe(Number(first.number.slice(-6)) + 1);
    });

    it('recomputes the total when the lines change', async () => {
      const requisition = await newRequisition();
      const updated = await requisitions.update(
        requisition.id,
        { lines: [{ description: 'Resma de papel A4', quantity: 4, estimatedUnitPrice: 250 }] },
        organizationId,
      );
      expect(updated.totalAmount).toBe(1_000);
      expect(updated.lines).toHaveLength(1);
    });

    it('refuses to change under the approver once it is submitted', async () => {
      const requisition = await newRequisition();
      await requisitions.submit(requisition.id, organizationId);

      await expect(
        requisitions.update(requisition.id, { notes: 'otra cosa' }, organizationId),
      ).rejects.toThrow();
    });

    it('records who decided and why, not just that it was decided', async () => {
      const requisition = await newRequisition();
      await requisitions.submit(requisition.id, organizationId);
      const rejected = await requisitions.reject(
        requisition.id,
        organizationId,
        APPROVER,
        'Fuera de presupuesto este trimestre',
      );

      expect(rejected.status).toBe(PurchaseRequisitionStatus.REJECTED);
      expect(rejected.decidedByUserId).toBe(APPROVER);
      expect(rejected.decidedAt).toBeTruthy();
      expect(rejected.rejectionReason).toBe('Fuera de presupuesto este trimestre');
    });

    it('refuses a transition the lifecycle does not allow', async () => {
      const requisition = await newRequisition();
      // Straight from draft to approved skips the review the approval is supposed to be.
      await expect(
        requisitions.approve(requisition.id, organizationId, APPROVER),
      ).rejects.toThrow();
    });

    it('lets nobody approve their own request while someone else could (QA A-11)', async () => {
      const mine = await newRequisition();
      await requisitions.submit(mine.id, organizationId);

      // A second member exists: the requester approving their own request is no control at all.
      const [colleague] = await dataSource.query(
        `INSERT INTO users ("firstName", "lastName", email) VALUES ('Ana', 'Revisa', $1) RETURNING id`,
        [`approver-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`],
      );
      await dataSource.query(
        'INSERT INTO user_organizations (user_id, organization_id) VALUES ($1, $2)',
        [colleague.id, organizationId],
      );
      try {
        await expect(requisitions.approve(mine.id, organizationId, REQUESTER)).rejects.toMatchObject({
          messageKey: 'procurement.cannot_approve_own_requisition',
        });
        // And the document says so beforehand, to each of them: the screen does not offer a button the
        // server is going to refuse (auditoría V-06).
        const pending = await requisitions.findOne(mine.id, organizationId);
        expect((await requisitions.forApproval(pending, REQUESTER)).approvalBlockedKey).toBe('approvals.blocked.own_request');
        expect((await requisitions.forApproval(pending, colleague.id)).approvalBlockedKey).toBeNull();
        const approved = await requisitions.approve(mine.id, organizationId, colleague.id);
        expect(approved.status).toBe(PurchaseRequisitionStatus.APPROVED);
      } finally {
        await dataSource.query('DELETE FROM user_organizations WHERE user_id = $1', [colleague.id]);
        await dataSource.query('DELETE FROM users WHERE id = $1', [colleague.id]);
      }
    });

    it('lets a one-person company approve its own request: there is nobody else to ask', async () => {
      const mine = await newRequisition();
      await requisitions.submit(mine.id, organizationId);
      const pending = await requisitions.findOne(mine.id, organizationId);
      expect((await requisitions.forApproval(pending, REQUESTER)).approvalBlockedKey).toBeNull();
      const approved = await requisitions.approve(mine.id, organizationId, REQUESTER);
      expect(approved.status).toBe(PurchaseRequisitionStatus.APPROVED);
    });

    it('keeps a decided requisition even when somebody deletes it', async () => {
      const requisition = await newRequisition();
      await requisitions.submit(requisition.id, organizationId);
      await requisitions.approve(requisition.id, organizationId, APPROVER);

      // It is part of the record of what the business decided.
      await expect(requisitions.remove(requisition.id, organizationId)).rejects.toThrow();
    });
  });

  describe('orders', () => {
    const newOrder = () =>
      orders.create(
        {
          supplierId,
          lines: [
            { description: 'Resma de papel A4', quantity: 10, unitPrice: 230, taxRate: 0.18 },
            { description: 'Tóner negro', quantity: 2, unitPrice: 3_400 },
          ],
        },
        organizationId,
        REQUESTER,
      );

    it('totals itself, tax and all, from the agreed prices', async () => {
      const order = await newOrder();

      expect(order.number).toMatch(/^PO-\d{4}-\d{6}$/);
      expect(order.subtotal).toBe(9_100); // 10 × 230 + 2 × 3,400
      expect(order.taxTotal).toBe(414); // 18 % of the paper only
      expect(order.total).toBe(9_514);
    });

    /** The one document that named a blocked supplier: bills, quotations and agreements refused it (FU-47). */
    it('is neither written to a blocked supplier nor taken any further once it is blocked', async () => {
      const block = (status: SupplierStatus) =>
        dataSource.getRepository(Supplier).update({ id: supplierId }, { status, blockedReason: status === SupplierStatus.BLOCKED ? 'QA: cuenta en disputa' : null });
      const refusal = { messageKey: 'suppliers.blocked', params: { supplier: 'OfiSuministros SRL', reason: 'QA: cuenta en disputa' } };
      const order = await newOrder();

      await block(SupplierStatus.BLOCKED);
      await expect(newOrder()).rejects.toMatchObject(refusal);
      await expect(orders.submit(order.id, organizationId)).rejects.toMatchObject(refusal);
      // It can still be corrected: its notes are not a purchase.
      await orders.update(order.id, { notes: 'En espera', supplierId }, organizationId);

      await block(SupplierStatus.ACTIVE);
      await orders.submit(order.id, organizationId);
      await block(SupplierStatus.BLOCKED);
      await expect(orders.approve(order.id, organizationId, APPROVER)).rejects.toMatchObject(refusal);
      expect((await orders.cancel(order.id, organizationId, 'Proveedor bloqueado')).status).toBe(PurchaseOrderStatus.CANCELLED);
    });

    it('posts nothing to the ledger: an order is a commitment, not a transaction', async () => {
      await newOrder();

      const [{ count }] = await dataSource.query(
        `SELECT COUNT(*) AS count FROM "journal_entries" WHERE "organization_id" = $1`,
        [organizationId],
      );
      expect(Number(count)).toBe(0);
    });

    it('cannot be edited once the supplier has seen it', async () => {
      const order = await newOrder();
      await orders.submit(order.id, organizationId);
      await orders.approve(order.id, organizationId, APPROVER);
      await orders.send(order.id, organizationId);

      await expect(
        orders.update(order.id, { notes: 'cambio de precio' }, organizationId),
      ).rejects.toThrow();
    });

    it('is rejected with a reason, back to draft, and the reason clears on resubmission (QA A-11)', async () => {
      const order = await newOrder();
      await orders.submit(order.id, organizationId);

      await expect(orders.reject(order.id, organizationId, APPROVER, '   ')).rejects.toMatchObject({
        messageKey: 'procurement.rejection_reason_required',
      });

      const rejected = await orders.reject(order.id, organizationId, APPROVER, 'Precio fuera de contrato');
      expect(rejected.status).toBe(PurchaseOrderStatus.DRAFT);
      expect(rejected.rejectionReason).toBe('Precio fuera de contrato');
      expect(rejected.rejectedByUserId).toBe(APPROVER);
      expect(rejected.rejectedAt).toBeTruthy();

      // Rejecting a draft is not a decision anyone is waiting for.
      await expect(orders.reject(order.id, organizationId, APPROVER, 'otra vez')).rejects.toMatchObject({
        messageKey: 'procurement.only_pending_order_can_be_rejected',
      });

      const resubmitted = await orders.submit(order.id, organizationId);
      expect(resubmitted.status).toBe(PurchaseOrderStatus.PENDING_APPROVAL);
      expect(resubmitted.rejectionReason).toBeNull();
      expect(resubmitted.rejectedByUserId).toBeNull();
    });

    it('costs a foreign-currency delivery at the spot rate of the day it arrives (QA A-12)', async () => {
      const exchangeRates = { resolveForPosting: jest.fn(async () => ({ rate: 1.1 })) };
      const fx = new PurchaseOrdersService(
        dataSource.getRepository(PurchaseOrder),
        dataSource,
        requisitions,
        goodsReceipts,
        unitConversionsFor(dataSource),
        exchangeRates as never,
        new EventEmitter2(),
        afterCommit,
      );
      const order = await fx.create(
        { supplierId, currencyCode: 'eur', lines: [{ description: 'Válvula', quantity: 2, unitPrice: 100 }] },
        organizationId,
        REQUESTER,
      );
      expect(order.currencyCode).toBe('EUR');
      await fx.submit(order.id, organizationId);
      await fx.approve(order.id, organizationId, APPROVER);
      await fx.send(order.id, organizationId);

      const received = await fx.receive(order.id, { receivedAt: '2026-09-15' }, organizationId);

      expect(exchangeRates.resolveForPosting).toHaveBeenCalledWith(
        expect.anything(), organizationId, 'EUR', expect.any(String), '2026-09-15', null,
      );
      const handed = goodsReceipts.receiveGoods.mock.calls.at(-1)?.[2] as { lines: Array<{ unitCost: number }> };
      // 100 EUR at 1.1, not 100 "units" of the books currency.
      expect(handed.lines[0].unitCost).toBeCloseTo(110, 6);
      expect(Number(received.exchangeRate)).toBeCloseTo(1.1, 6);
    });

    it('tracks what is still outstanding as deliveries arrive', async () => {
      const order = await newOrder();
      await orders.submit(order.id, organizationId);
      await orders.approve(order.id, organizationId, APPROVER);
      const sent = await orders.send(order.id, organizationId);

      const partial = await orders.receive(
        order.id,
        { lines: [{ lineId: sent.lines[0].id, quantity: 4 }] },
        organizationId,
      );
      expect(partial.status).toBe(PurchaseOrderStatus.PARTIALLY_RECEIVED);
      expect(partial.lines.find((l) => l.id === sent.lines[0].id)?.receivedQuantity).toBe(4);
      // The delivery is handed to inventory as it arrives — quantity and agreed cost — so stock
      // and the ledger move with the receipt, not with the supplier's invoice weeks later.
      const handed = goodsReceipts.receiveGoods.mock.calls.at(-1)?.[2] as {
        lines: Array<{ quantity: number; unitCost: number }>;
      };
      expect(handed.lines).toEqual([expect.objectContaining({ quantity: 4 })]);

      const complete = await orders.receive(
        order.id,
        {
          lines: [
            { lineId: sent.lines[0].id, quantity: 6 },
            { lineId: sent.lines[1].id, quantity: 2 },
          ],
        },
        organizationId,
      );
      expect(complete.status).toBe(PurchaseOrderStatus.RECEIVED);
    });

    it('is owed the last millionth as long as the warehouse has not got it', async () => {
      const order = await newOrder();
      await orders.submit(order.id, organizationId);
      await orders.approve(order.id, organizationId, APPROVER);
      const sent = await orders.send(order.id, organizationId);
      const [paper, toner] = sent.lines;

      // Purchasing forgave up to a millionth and closed the order; the warehouse had not received it.
      const almost = await orders.receive(
        order.id,
        { lines: [{ lineId: paper.id, quantity: 9.999999 }, { lineId: toner.id, quantity: 2 }] },
        organizationId,
      );
      expect(almost.status).toBe(PurchaseOrderStatus.PARTIALLY_RECEIVED);

      const complete = await orders.receive(order.id, {}, organizationId);
      const handed = goodsReceipts.receiveGoods.mock.calls.at(-1)?.[2] as { lines: Array<{ quantity: number }> };
      expect(handed.lines.map((line) => line.quantity)).toEqual([0.000001]);
      expect(complete.status).toBe(PurchaseOrderStatus.RECEIVED);
      expect(Number(complete.lines.find((line) => line.id === paper.id)?.receivedQuantity)).toBe(10);
    });

    it('is ordered from the headquarters, and received where it was ordered', async () => {
      //  A company that has set up branches: the document says where it happened.
      const [hq] = await dataSource.query(
        `INSERT INTO "branches" ("organization_id", "code", "name", "is_headquarters")
         VALUES ($1, 'MATRIZ', 'Casa matriz', true) RETURNING "id"`,
        [organizationId],
      );
      const order = await newOrder();
      expect(order.branchId).toBe(hq.id);

      await orders.submit(order.id, organizationId);
      await orders.approve(order.id, organizationId, APPROVER);
      const sent = await orders.send(order.id, organizationId);
      await orders.receive(order.id, { lines: [{ lineId: sent.lines[0].id, quantity: 1 }] }, organizationId);

      const [receipt] = await dataSource.query(
        `SELECT "branch_id" FROM "purchase_order_receipts" WHERE "order_id" = $1`,
        [order.id],
      );
      expect(receipt.branch_id).toBe(hq.id);
    });

    it('is issued from no branch at all in a company that has none', async () => {
      const order = await newOrder();
      expect(order.branchId).toBeNull();
    });

    it('refuses a delivery larger than what was ordered', async () => {
      const order = await newOrder();
      await orders.submit(order.id, organizationId);
      await orders.approve(order.id, organizationId, APPROVER);
      const sent = await orders.send(order.id, organizationId);

      await expect(
        orders.receive(order.id, { lines: [{ lineId: sent.lines[0].id, quantity: 11 }] }, organizationId),
      ).rejects.toThrow();
    });

    it('refuses to receive against an order the supplier has not been sent', async () => {
      const order = await newOrder();
      await expect(
        orders.receive(order.id, { lines: [{ lineId: order.lines[0].id, quantity: 1 }] }, organizationId),
      ).rejects.toThrow();
    });

    it('carries an approved requisition across, and keeps the two attached', async () => {
      const requisition = await newRequisition();
      await requisitions.submit(requisition.id, organizationId);
      await requisitions.approve(requisition.id, organizationId, APPROVER);

      const order = await orders.createFromRequisition(
        requisition.id,
        supplierId,
        organizationId,
        REQUESTER,
      );

      expect(order.lines).toHaveLength(2);
      // The requester's estimate opens the negotiation; the buyer edits it to what was agreed.
      expect(order.subtotal).toBe(9_500);
      expect(order.requisitionId).toBe(requisition.id);

      const converted = await requisitions.findOne(requisition.id, organizationId);
      expect(converted.status).toBe(PurchaseRequisitionStatus.CONVERTED_TO_PO);
      expect(converted.purchaseOrderId).toBe(order.id);
    });

    it('refuses to order from a requisition nobody approved', async () => {
      const requisition = await newRequisition();
      await expect(
        orders.createFromRequisition(requisition.id, supplierId, organizationId, REQUESTER),
      ).rejects.toThrow();
    });
  });

  /**
   * A receipt is a document (audit H-03): it has a number and a list of its own, it can be opened
   * by itself, and it can be voided — but not once any of it has been billed.
   */
  describe('goods receipts', () => {
    let receipts: GoodsReceiptsService;
    beforeAll(() => {
      receipts = new GoodsReceiptsService(dataSource, orders, goodsReceipts as never, new EventEmitter2());
    });

    const sentOrder = async () => {
      const order = await orders.create(
        {
          supplierId,
          lines: [
            { description: 'Resma de papel A4', quantity: 10, unitPrice: 230 },
            { description: 'Tóner negro', quantity: 2, unitPrice: 3_400 },
          ],
        },
        organizationId,
        REQUESTER,
      );
      await orders.submit(order.id, organizationId);
      await orders.approve(order.id, organizationId, APPROVER);
      return orders.send(order.id, organizationId);
    };

    it('is numbered, dated the day stated, and listed with its order and supplier', async () => {
      const order = await sentOrder();
      const receipt = await receipts.create(
        { orderId: order.id, receivedAt: '2026-03-02', lines: [{ lineId: order.lines[0].id, quantity: 4 }] },
        organizationId,
        REQUESTER,
      );

      expect(receipt.number).toMatch(/^GR-2026-\d{6}$/);
      expect(receipt.status).toBe(GoodsReceiptStatus.POSTED);
      expect(receipt.receivedAt.slice(0, 10)).toBe('2026-03-02');
      expect(receipt.orderNumber).toBe(order.number);
      expect(receipt.lines).toEqual([
        expect.objectContaining({ description: 'Resma de papel A4', quantity: 4, ordered: 10, receivedOnOrder: 4 }),
      ]);

      const page = await receipts.findAll(organizationId, { orderId: order.id });
      expect(page.total).toBe(1);
      expect(page.items[0]).toMatchObject({ number: receipt.number, orderNumber: order.number, lineCount: 1, value: 920 });
    });

    it('voids: the order is owed the goods again and the stock goes back out', async () => {
      const order = await sentOrder();
      goodsReceipts.receiveGoods.mockResolvedValueOnce({ journalEntryId: null, stocked: [true, true], lots: [[], []], warehouseId: null });
      const receipt = await receipts.create({ orderId: order.id }, organizationId, REQUESTER);
      expect((await orders.findOne(order.id, organizationId)).status).toBe(PurchaseOrderStatus.RECEIVED);

      const voided = await receipts.voidReceipt(receipt.id, { reason: 'Llegó a otra empresa' }, organizationId, REQUESTER);

      expect(voided.status).toBe(GoodsReceiptStatus.VOID);
      expect(voided.voidReason).toBe('Llegó a otra empresa');
      const reopened = await orders.findOne(order.id, organizationId);
      expect(reopened.status).toBe(PurchaseOrderStatus.SENT);
      expect(reopened.lines.every((line) => Number(line.receivedQuantity) === 0)).toBe(true);
      // Lines without a catalogue product moved no stock, so there is nothing to give back.
      expect(goodsReceipts.returnGoods).toHaveBeenLastCalledWith(
        expect.anything(),
        organizationId,
        expect.objectContaining({ reference: receipt.number, lines: [], posted: false }),
        REQUESTER,
      );

      await expect(
        receipts.voidReceipt(receipt.id, { reason: 'Otra vez' }, organizationId, REQUESTER),
      ).rejects.toMatchObject({ messageKey: 'procurement.receipt_already_voided' });
    });

    it('refuses once any of it has been billed', async () => {
      const order = await sentOrder();
      const receipt = await receipts.create(
        { orderId: order.id, lines: [{ lineId: order.lines[0].id, quantity: 4 }] },
        organizationId,
        REQUESTER,
      );
      // The bill matched against the order cleared «received not invoiced» for three of them.
      await dataSource.query(`UPDATE "purchase_order_lines" SET "billed_quantity" = 3 WHERE "id" = $1`, [order.lines[0].id]);

      await expect(
        receipts.voidReceipt(receipt.id, { reason: 'Error' }, organizationId, REQUESTER),
      ).rejects.toMatchObject({ messageKey: 'procurement.receipt_already_billed' });
      expect((await receipts.findOne(receipt.id, organizationId)).status).toBe(GoodsReceiptStatus.POSTED);
    });
    it('returns part of a line: stock goes back out, the order is owed it again, and billed goods need a debit note (CMP-15)', async () => {
      const order = await sentOrder();
      goodsReceipts.receiveGoods.mockResolvedValueOnce({ journalEntryId: null, stocked: [false], lots: [[]], warehouseId: null });
      const receipt = await receipts.create(
        { orderId: order.id, lines: [{ lineId: order.lines[0].id, quantity: 10 }] },
        organizationId,
        REQUESTER,
      );

      const back = await receipts.returnToSupplier(
        receipt.id,
        { lines: [{ lineId: order.lines[0].id, quantity: 3 }], reason: 'Resmas mojadas' },
        organizationId,
        REQUESTER,
      );
      expect(back.number).toMatch(/^DEV-\d{4}-\d{6}$/);
      expect(back.lines).toEqual([expect.objectContaining({ quantity: 3, unitCost: 230 })]);
      expect(goodsReceipts.returnGoods).toHaveBeenLastCalledWith(
        expect.anything(),
        organizationId,
        expect.objectContaining({ reference: back.number, sourceType: 'purchase_return' }),
        REQUESTER,
      );
      const after = await orders.findOne(order.id, organizationId);
      expect(Number(after.lines.find((l) => l.id === order.lines[0].id)?.receivedQuantity)).toBe(7);
      expect(after.status).toBe(PurchaseOrderStatus.PARTIALLY_RECEIVED);
      const view = await receipts.findOne(receipt.id, organizationId);
      expect(view.lines[0]).toMatchObject({ quantity: 10, returnedQuantity: 3 });

      // More than what is left of the receipt is refused…
      await expect(
        receipts.returnToSupplier(receipt.id, { lines: [{ lineId: order.lines[0].id, quantity: 8 }], reason: 'Otra' }, organizationId, REQUESTER),
      ).rejects.toMatchObject({ messageKey: 'procurement.return_exceeds_received' });
      // …and so is giving back goods the supplier already billed: that is a debit note, not a return.
      await dataSource.query(`UPDATE "purchase_order_lines" SET "billed_quantity" = 7 WHERE "id" = $1`, [order.lines[0].id]);
      await expect(
        receipts.returnToSupplier(receipt.id, { lines: [{ lineId: order.lines[0].id, quantity: 1 }], reason: 'Otra' }, organizationId, REQUESTER),
      ).rejects.toMatchObject({ messageKey: 'procurement.return_of_billed_goods_needs_debit_note' });
    });

    it('voids only what is still in after a return', async () => {
      const order = await sentOrder();
      const receipt = await receipts.create(
        { orderId: order.id, lines: [{ lineId: order.lines[0].id, quantity: 5 }] },
        organizationId,
        REQUESTER,
      );
      await receipts.returnToSupplier(receipt.id, { lines: [{ lineId: order.lines[0].id, quantity: 2 }], reason: 'Dañadas' }, organizationId, REQUESTER);
      await receipts.voidReceipt(receipt.id, { reason: 'Recepción duplicada' }, organizationId, REQUESTER);
      const after = await orders.findOne(order.id, organizationId);
      expect(after.lines.every((line) => Number(line.receivedQuantity) === 0)).toBe(true);
      expect(after.status).toBe(PurchaseOrderStatus.SENT);
    });
  });

  describe('closing an order and receipt tolerance (CMP-15)', () => {
    const sent = async () => {
      const order = await orders.create(
        { supplierId, lines: [{ description: 'Resma de papel A4', quantity: 10, unitPrice: 230 }] },
        organizationId,
        REQUESTER,
      );
      await orders.submit(order.id, organizationId);
      await orders.approve(order.id, organizationId, APPROVER);
      return orders.send(order.id, organizationId);
    };

    it('closes what will not arrive, keeps what did, and receives nothing more', async () => {
      const order = await sent();
      await orders.receive(order.id, { lines: [{ lineId: order.lines[0].id, quantity: 6 }] }, organizationId);

      const closed = await orders.close(order.id, organizationId, 'El proveedor descontinuó el producto');
      expect(closed.status).toBe(PurchaseOrderStatus.CLOSED);
      expect(closed.closeReason).toBe('El proveedor descontinuó el producto');
      expect(closed.closedAt).toBeInstanceOf(Date);
      expect(Number(closed.lines[0].receivedQuantity)).toBe(6);

      await expect(
        orders.receive(order.id, { lines: [{ lineId: order.lines[0].id, quantity: 1 }] }, organizationId),
      ).rejects.toBeDefined();
    });

    it('cannot close an order that was never sent', async () => {
      const draft = await orders.create(
        { supplierId, lines: [{ description: 'Tóner', quantity: 1, unitPrice: 3_400 }] },
        organizationId,
        REQUESTER,
      );
      await expect(orders.close(draft.id, organizationId, 'No hace falta')).rejects.toBeDefined();
      expect((await orders.findOne(draft.id, organizationId)).status).toBe(PurchaseOrderStatus.DRAFT);
    });

    it('accepts an over-delivery only within the tolerance the company set', async () => {
      const order = await sent();
      await expect(
        orders.receive(order.id, { lines: [{ lineId: order.lines[0].id, quantity: 10.5 }] }, organizationId),
      ).rejects.toBeDefined();

      await dataSource.query(
        `INSERT INTO "organization_settings" ("organization_id", "base_currency", "po_receipt_over_tolerance_bps") VALUES ($1, 'USD', 500)
         ON CONFLICT ("organization_id") DO UPDATE SET "po_receipt_over_tolerance_bps" = 500`,
        [organizationId],
      );
      const received = await orders.receive(order.id, { lines: [{ lineId: order.lines[0].id, quantity: 10.5 }] }, organizationId);
      expect(received.status).toBe(PurchaseOrderStatus.RECEIVED);
      await expect(
        orders.receive(order.id, { lines: [{ lineId: order.lines[0].id, quantity: 0.1 }] }, organizationId),
      ).rejects.toBeDefined();
    });
  });
});
