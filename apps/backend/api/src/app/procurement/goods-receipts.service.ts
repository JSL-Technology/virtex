import { MovedLot, normaliseDocumentLots } from '../inventory/contracts/stock-lots.contract';
import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { announce } from '../common/events/domain-event';
import { BUSINESS_EVENTS } from '../contracts/business-events/business-events.contract';
import { DataSource } from 'typeorm';
import { GoodsReceiptStatus, PurchaseOrderStatus } from '@virtex/shared/types';
import { PurchaseOrderReceipt } from './entities/purchase-order-receipt.entity';
import { PurchaseOrder } from './entities/purchase-order.entity';
import { PurchaseOrderLine } from './entities/purchase-order-line.entity';
import { CreateGoodsReceiptDto, GoodsReceiptQueryDto, ReturnGoodsDto, VoidGoodsReceiptDto } from './dto/goods-receipt.dto';
import { PurchaseReturn, PurchaseReturnLine } from './entities/purchase-return.entity';
import { allocateDocumentNumber, DOCUMENT_SEQUENCE_SCOPE } from '../shared/numbering/document-numbers';
import { PurchaseOrdersService } from './purchase-orders.service';
import { GoodsReceiptPort } from '../inventory/contracts/goods-receipt.contract';
import { BadRequestError, ConflictError, NotFoundError } from '../i18n/localized.exception';
import { applyBranchScope, assertDocumentInScope, loadBranchScope } from '../organizations/contracts/branch.contract';
import { organizationToday, organizationDays } from '../organizations/contracts/fiscal-today.contract';
import { roundAmount } from '../common/money';

/** Quantities carry six decimals; comparisons tolerate the last one. */
const QUANTITY_EPSILON = 0.000001;
const roundQuantity = (value: number): number => roundAmount(value, 6);

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  pages: number;
}

/** A receipt as the list shows it. */
export interface GoodsReceiptRow {
  id: string;
  number: string;
  receivedAt: string;
  status: GoodsReceiptStatus;
  orderId: string;
  orderNumber: string;
  supplierId: string;
  supplierName: string | null;
  warehouseId: string | null;
  branchId: string | null;
  journalEntryId: string | null;
  lineCount: number;
  /** In the books' currency, at the cost each line came in at. */
  value: number;
}

/** One line of a receipt as the document shows it: what arrived, and how much of it was billed. */
export interface GoodsReceiptLineView {
  lineId: string;
  productId: string | null;
  description: string;
  quantity: number;
  unitCost: number;
  value: number;
  stocked: boolean;
  /** Units of this line already sent back to the supplier (CMP-15). */
  returnedQuantity?: number;
  /** The lots or serial numbers it brought in, in stock units (V4); absent for an untracked product. */
  lots?: MovedLot[];
  ordered: number | null;
  receivedOnOrder: number | null;
  billedOnOrder: number | null;
}

export interface GoodsReceiptView {
  id: string;
  number: string;
  status: GoodsReceiptStatus;
  receivedAt: string;
  receivedByUserId: string | null;
  orderId: string;
  orderNumber: string;
  supplierId: string;
  supplierName: string | null;
  currencyCode: string;
  warehouseId: string | null;
  branchId: string | null;
  notes: string | null;
  journalEntryId: string | null;
  reversalJournalEntryId: string | null;
  voidReason: string | null;
  voidedAt: Date | null;
  value: number;
  lines: GoodsReceiptLineView[];
}

/**
 * Goods receipts as documents (audit H-03).
 *
 * A delivery was recorded from inside the purchase order and kept as a row nobody could list, open
 * or undo. It is the document Odoo calls a *Receipt*, NetSuite an *Item Receipt* and SAP a goods
 * receipt (MIGO 101): what the three-way match pairs with the supplier's bill, and what moved the
 * stock. Here it gets its list, its own page, and a void (MIGO 102) — refused once any of it has
 * been billed, because the bill already cleared «received not invoiced» for those goods.
 */
@Injectable()
export class GoodsReceiptsService {
  private readonly logger = new Logger(GoodsReceiptsService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly orders: PurchaseOrdersService,
    private readonly inventory: GoodsReceiptPort,
    private readonly events: EventEmitter2,
  ) {}

  /** Record a delivery against an order and answer with the receipt it became. */
  async create(dto: CreateGoodsReceiptDto, organizationId: string, actorUserId: string): Promise<GoodsReceiptView> {
    const { orderId, ...delivery } = dto;
    // Opening the order checks the person can see its branch.
    await this.orders.findOne(orderId, organizationId, actorUserId);
    const { receipt } = await this.orders.receiveDocument(orderId, delivery, organizationId, actorUserId);
    const view = await this.findOne(receipt.id, organizationId);
    announce(this.events, BUSINESS_EVENTS.GOODS_RECEIPT_CREATED, {
      organizationId,
      actorUserId,
      receiptId: view.id,
      number: view.number,
      purchaseOrderId: view.orderId,
      purchaseOrderNumber: view.orderNumber,
      supplierId: view.supplierId,
      supplierName: view.supplierName,
      currencyCode: view.currencyCode,
    });
    return view;
  }

  async findAll(
    organizationId: string,
    query: GoodsReceiptQueryDto = {},
    actorUserId?: string,
  ): Promise<Paged<GoodsReceiptRow>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 50;
    const qb = this.dataSource.manager
      .createQueryBuilder(PurchaseOrderReceipt, 'receipt')
      .innerJoin('receipt.order', 'order')
      .leftJoin('order.supplier', 'supplier')
      .where('receipt.organizationId = :organizationId', { organizationId });
    if (query.supplierId) qb.andWhere('order.supplierId = :supplierId', { supplierId: query.supplierId });
    if (query.orderId) qb.andWhere('receipt.orderId = :orderId', { orderId: query.orderId });
    if (query.warehouseId) qb.andWhere('receipt.warehouseId = :warehouseId', { warehouseId: query.warehouseId });
    if (query.status) qb.andWhere('receipt.status = :status', { status: query.status });
    const { start, end } = await organizationDays(this.dataSource.manager, organizationId, query);
    if (start) qb.andWhere('receipt.receivedAt >= :start', { start });
    if (end) qb.andWhere('receipt.receivedAt < :end', { end });
    if (actorUserId || query.branchId) {
      const scope = await loadBranchScope(this.dataSource.manager, organizationId, actorUserId ?? null);
      applyBranchScope(qb, 'receipt', scope, query.branchId);
    }

    const total = await qb.getCount();
    const rows = await qb
      .select([
        'receipt.id AS "id"',
        'receipt.number AS "number"',
        'receipt.receivedAt AS "receivedAt"',
        'receipt.status AS "status"',
        'receipt.orderId AS "orderId"',
        'order.number AS "orderNumber"',
        'order.supplierId AS "supplierId"',
        'supplier.name AS "supplierName"',
        'receipt.warehouseId AS "warehouseId"',
        'receipt.branchId AS "branchId"',
        'receipt.journalEntryId AS "journalEntryId"',
      ])
      .addSelect('jsonb_array_length(receipt.lines)', 'lineCount')
      .addSelect(
        `(SELECT COALESCE(SUM((l->>'quantity')::numeric * (l->>'unitCost')::numeric), 0)
            FROM jsonb_array_elements(receipt.lines) l)`,
        'value',
      )
      .orderBy('receipt.receivedAt', 'DESC')
      .addOrderBy('receipt.number', 'DESC')
      .offset((page - 1) * limit)
      .limit(limit)
      .getRawMany<GoodsReceiptRow>();

    const items = rows.map((row) => ({
      ...row,
      receivedAt: new Date(row.receivedAt).toISOString(),
      lineCount: Number(row.lineCount),
      value: roundAmount(Number(row.value)),
    }));
    return { items, total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) };
  }

  async findOne(id: string, organizationId: string, actorUserId?: string): Promise<GoodsReceiptView> {
    const receipt = await this.dataSource.manager.findOne(PurchaseOrderReceipt, {
      where: { id, organizationId },
      relations: ['order', 'order.supplier', 'order.lines'],
    });
    if (!receipt || !receipt.order) throw new NotFoundError('procurement.receipt_not_found');
    if (actorUserId) {
      assertDocumentInScope(await loadBranchScope(this.dataSource.manager, organizationId, actorUserId), receipt.branchId);
    }
    const orderLines = new Map((receipt.order.lines ?? []).map((line) => [line.id, line]));
    const lines = (receipt.lines ?? []).map((line) => {
      const ordered = orderLines.get(line.lineId);
      return {
        ...line,
        value: roundAmount(line.quantity * line.unitCost),
        ordered: ordered ? Number(ordered.quantity) : null,
        receivedOnOrder: ordered ? Number(ordered.receivedQuantity) : null,
        billedOnOrder: ordered ? Number(ordered.billedQuantity) : null,
      };
    });
    return {
      id: receipt.id,
      number: receipt.number,
      status: receipt.status,
      receivedAt: new Date(receipt.receivedAt).toISOString(),
      receivedByUserId: receipt.receivedByUserId,
      orderId: receipt.orderId,
      orderNumber: receipt.order.number,
      supplierId: receipt.order.supplierId,
      supplierName: receipt.order.supplier?.name ?? null,
      currencyCode: receipt.order.currencyCode,
      warehouseId: receipt.warehouseId,
      branchId: receipt.branchId,
      notes: receipt.notes,
      journalEntryId: receipt.journalEntryId,
      reversalJournalEntryId: receipt.reversalJournalEntryId,
      voidReason: receipt.voidReason,
      voidedAt: receipt.voidedAt,
      value: roundAmount(lines.reduce((sum, line) => sum + line.value, 0)),
      lines,
    };
  }

  /**
   * Undo a receipt: the goods go back out of the warehouse at the cost they came in at, the
   * receipt's entry is reversed, and the order is owed those quantities again.
   *
   * Refused when any of the receipt has been billed — the bill cleared «received not invoiced»
   * for it, so un-receiving would leave that account short — and, by the stock ledger, when the
   * warehouse no longer holds the goods: what was received and then sold cannot be un-received.
   * Both are the cases where a *return to the supplier* (a debit note) is the right document.
   */
  async voidReceipt(
    id: string,
    dto: VoidGoodsReceiptDto,
    organizationId: string,
    actorUserId: string,
  ): Promise<GoodsReceiptView> {
    const reason = dto.reason.trim();
    await this.dataSource.transaction(async (manager) => {
      await manager.query(
        `SELECT "id" FROM "purchase_order_receipts" WHERE "id" = $1 AND "organization_id" = $2 FOR UPDATE`,
        [id, organizationId],
      );
      const receipt = await manager.findOne(PurchaseOrderReceipt, { where: { id, organizationId } });
      if (!receipt) throw new NotFoundError('procurement.receipt_not_found');
      if (receipt.status === GoodsReceiptStatus.VOID) {
        throw new ConflictError('procurement.receipt_already_voided', { number: receipt.number });
      }

      // The order's lines, locked: a bill matched against them right now must wait for this.
      await manager.query(
        `SELECT "id" FROM "purchase_order_lines" WHERE "order_id" = $1 ORDER BY "id" FOR UPDATE`,
        [receipt.orderId],
      );
      const order = await manager.findOne(PurchaseOrder, {
        where: { id: receipt.orderId, organizationId },
        relations: ['lines'],
      });
      if (!order) throw new NotFoundError('procurement.order_not_found', { id: receipt.orderId });
      const byId = new Map(order.lines.map((line) => [line.id, line]));

      // What is still in from this receipt: a return already sent part of it back (CMP-15).
      const stillIn = (line: (typeof receipt.lines)[number]) => roundQuantity(line.quantity - (line.returnedQuantity ?? 0));
      for (const line of receipt.lines) {
        const orderLine = byId.get(line.lineId);
        if (!orderLine) continue;
        const remaining = roundQuantity(Number(orderLine.receivedQuantity) - stillIn(line));
        if (Number(orderLine.billedQuantity) - remaining > QUANTITY_EPSILON) {
          throw new BadRequestError('procurement.receipt_already_billed', {
            number: receipt.number,
            description: orderLine.description,
          });
        }
      }

      const date = dto.reversalDate ? dto.reversalDate.slice(0, 10) : await organizationToday(manager, organizationId);
      const reversalJournalEntryId = await this.inventory.returnGoods(
        manager,
        organizationId,
        {
          reference: receipt.number,
          sourceType: 'purchase_order_receipt',
          sourceId: receipt.id,
          date,
          reason: `Anulación de recepción ${receipt.number}: ${reason}`,
          warehouseId: receipt.warehouseId,
          posted: receipt.journalEntryId !== null,
          lines: receipt.lines
            .filter((line) => line.stocked && line.productId && stillIn(line) > QUANTITY_EPSILON)
            .map((line) => ({ productId: line.productId as string, quantity: stillIn(line), unitCost: line.unitCost, stockFactor: line.stockFactor ?? 1 })),
          // The lots this receipt brought in and are still in go back out (V4).
          reverseOf: { sourceType: 'purchase_order_receipt', sourceId: receipt.id },
        },
        actorUserId,
      );

      for (const line of receipt.lines) {
        const orderLine = byId.get(line.lineId);
        if (!orderLine) continue;
        orderLine.receivedQuantity = Math.max(0, roundQuantity(Number(orderLine.receivedQuantity) - stillIn(line)));
        await manager.save(PurchaseOrderLine, orderLine);
      }
      // The order is owed those goods again — unless it was cancelled meanwhile, which stays.
      if (order.status === PurchaseOrderStatus.RECEIVED || order.status === PurchaseOrderStatus.PARTIALLY_RECEIVED) {
        const anyReceived = order.lines.some((line) => Number(line.receivedQuantity) > QUANTITY_EPSILON);
        await manager.update(
          PurchaseOrder,
          { id: order.id, organizationId },
          { status: anyReceived ? PurchaseOrderStatus.PARTIALLY_RECEIVED : PurchaseOrderStatus.SENT },
        );
      }

      receipt.status = GoodsReceiptStatus.VOID;
      receipt.voidReason = reason;
      receipt.voidedAt = new Date();
      receipt.voidedByUserId = actorUserId;
      receipt.reversalJournalEntryId = reversalJournalEntryId;
      await manager.save(PurchaseOrderReceipt, receipt);
      this.logger.log(`Recepción ${receipt.number} anulada: ${reason}.`);
    });
    return this.findOne(id, organizationId);
  }

  /**
   * Send part of a receipt back to the supplier (audit 2026-11-07, CMP-15).
   *
   * Voiding the whole receipt was the only way back. Each returned line leaves stock at the cost it
   * came in at, through the same inventory port a void uses (Dr GRNI / Cr Inventory); the order line
   * is owed those units again. A quantity the supplier has already billed cannot be returned here:
   * that is a debit note against the bill, which also gives the tax back.
   */
  async returnToSupplier(
    id: string,
    dto: ReturnGoodsDto,
    organizationId: string,
    actorUserId: string,
  ): Promise<PurchaseReturn> {
    const reason = dto.reason.trim();
    return this.dataSource.transaction(async (manager) => {
      await manager.query(`SELECT "id" FROM "purchase_order_receipts" WHERE "id" = $1 AND "organization_id" = $2 FOR UPDATE`, [id, organizationId]);
      const receipt = await manager.findOne(PurchaseOrderReceipt, { where: { id, organizationId } });
      if (!receipt) throw new NotFoundError('procurement.receipt_not_found');
      if (receipt.status === GoodsReceiptStatus.VOID) {
        throw new ConflictError('procurement.receipt_already_voided', { number: receipt.number });
      }
      await manager.query(`SELECT "id" FROM "purchase_order_lines" WHERE "order_id" = $1 ORDER BY "id" FOR UPDATE`, [receipt.orderId]);
      const order = await manager.findOne(PurchaseOrder, { where: { id: receipt.orderId, organizationId }, relations: ['lines'] });
      if (!order) throw new NotFoundError('procurement.order_not_found', { id: receipt.orderId });
      const orderLines = new Map(order.lines.map((line) => [line.id, line]));

      const returned: PurchaseReturnLine[] = [];
      for (const requested of dto.lines) {
        const line = receipt.lines.find((l) => l.lineId === requested.lineId);
        if (!line) throw new BadRequestError('procurement.order_line_not_found', { id: requested.lineId });
        const available = roundQuantity(line.quantity - (line.returnedQuantity ?? 0));
        if (requested.quantity - available > QUANTITY_EPSILON) {
          throw new BadRequestError('procurement.return_exceeds_received', { description: line.description, received: available, returned: requested.quantity });
        }
        const orderLine = orderLines.get(line.lineId);
        if (orderLine && Number(orderLine.billedQuantity) - roundQuantity(Number(orderLine.receivedQuantity) - requested.quantity) > QUANTITY_EPSILON) {
          throw new BadRequestError('procurement.return_of_billed_goods_needs_debit_note', { description: line.description });
        }
        returned.push({
          lineId: line.lineId,
          productId: line.productId,
          description: line.description,
          quantity: requested.quantity,
          unitCost: line.unitCost,
          ...(requested.lots?.length ? { lots: normaliseDocumentLots(requested.lots) ?? undefined } : {}),
        });
      }

      const date = dto.date ? dto.date.slice(0, 10) : await organizationToday(manager, organizationId);
      const number = await allocateDocumentNumber(manager, organizationId, DOCUMENT_SEQUENCE_SCOPE.PURCHASE_RETURN, 'DEV', Number(date.slice(0, 4)));
      const journalEntryId = await this.inventory.returnGoods(
        manager,
        organizationId,
        {
          reference: number,
          sourceType: 'purchase_return',
          sourceId: receipt.id,
          date,
          reason: `Devolución ${number} de la recepción ${receipt.number}: ${reason}`,
          warehouseId: receipt.warehouseId,
          posted: receipt.journalEntryId !== null,
          lines: returned
            .filter((line) => line.productId && receipt.lines.find((l) => l.lineId === line.lineId)?.stocked)
            .map((line) => ({
              productId: line.productId as string,
              quantity: line.quantity,
              unitCost: line.unitCost,
              // In the unit the goods were received in (INV-14).
              stockFactor: receipt.lines.find((l) => l.lineId === line.lineId)?.stockFactor ?? 1,
              // The lots going back, when the return names them; otherwise the receipt's own (V4).
              lots: line.lots ?? null,
            })),
          reverseOf: { sourceType: 'purchase_order_receipt', sourceId: receipt.id },
        },
        actorUserId,
      );

      for (const line of returned) {
        const orderLine = orderLines.get(line.lineId);
        if (orderLine) {
          orderLine.receivedQuantity = Math.max(0, roundQuantity(Number(orderLine.receivedQuantity) - line.quantity));
          await manager.save(PurchaseOrderLine, orderLine);
        }
        const receiptLine = receipt.lines.find((l) => l.lineId === line.lineId)!;
        receiptLine.returnedQuantity = roundQuantity((receiptLine.returnedQuantity ?? 0) + line.quantity);
      }
      await manager.save(PurchaseOrderReceipt, receipt);
      // A closed order stays closed: what goes back is not owed again. An open one is owed it again.
      if (order.status === PurchaseOrderStatus.RECEIVED || order.status === PurchaseOrderStatus.PARTIALLY_RECEIVED) {
        const nothingLeft = order.lines.every((l) => Number(l.receivedQuantity) <= QUANTITY_EPSILON);
        await manager.update(PurchaseOrder, { id: order.id, organizationId }, {
          status: nothingLeft ? PurchaseOrderStatus.SENT : PurchaseOrderStatus.PARTIALLY_RECEIVED,
        });
      }
      const saved = await manager.save(
        manager.create(PurchaseReturn, {
          organizationId,
          number,
          receiptId: receipt.id,
          orderId: order.id,
          date,
          reason,
          lines: returned,
          journalEntryId,
          createdByUserId: actorUserId,
        }),
      );
      this.logger.log(`Devolución ${number} de la recepción ${receipt.number}.`);
      return saved;
    });
  }
}
