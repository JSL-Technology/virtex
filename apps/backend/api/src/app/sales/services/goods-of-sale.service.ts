import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { InventoryService, StockMovementContext, StockMovementOutcome } from '../../inventory/inventory.service';

/**
 * The one door from selling to the stock ledger, for invoices and the till: goods out on a sale, back
 * in on a void, a return or a credit note.
 *
 * Each of them moves stock in the same transaction as its money and its comprobante, so the stock
 * either moves with them or not at all. That shared transaction with the inventory module is kept
 * here, in one place, so the coupling to it is one seam to replace (by an outbox or a port) rather
 * than a call scattered through every flow.
 */
@Injectable()
export class GoodsOfSaleService {
  constructor(private readonly inventory: InventoryService) {}

  /** The goods of a document, held before its comprobante and its entries: see `StockLedgerService.hold`. */
  hold(manager: EntityManager, organizationId: string, productIds: Iterable<string | null | undefined>): Promise<void> {
    return this.inventory.holdGoods(manager, organizationId, productIds);
  }

  /** Goods leaving on a sale; the unit cost they left at, as the kardex valued them, and the lots. */
  decreaseStock(
    productId: string,
    quantity: number,
    manager: EntityManager,
    organizationId: string,
    movement: StockMovementContext,
  ): Promise<StockMovementOutcome> {
    return this.inventory.decreaseStock(productId, quantity, manager, organizationId, movement);
  }

  /**
   * What the till can sell of each product: what its branch's warehouse holds less what is set
   * aside there for customers' orders (INV-07). The warehouse is the one its sales leave from.
   */
  availableAt(organizationId: string, branchId: string | null) {
    return this.inventory.availableAt(organizationId, { branchId });
  }

  /** Goods coming back on a void, a return or a credit note; the unit cost the kardex takes them in at. */
  increaseStock(
    productId: string,
    quantity: number,
    manager: EntityManager,
    organizationId: string,
    movement: StockMovementContext,
  ): Promise<StockMovementOutcome> {
    return this.inventory.increaseStock(productId, quantity, manager, organizationId, movement);
  }
}
