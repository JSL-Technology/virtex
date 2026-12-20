import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { InventoryService, StockMovementContext, StockMovementOutcome } from '../inventory/inventory.service';

/**
 * The till's one door to the stock ledger: goods out on a sale, back in on a void or a return.
 *
 * A sale, a void and a return each move stock in the same transaction as their money and their
 * comprobante, so the stock either moves with them or not at all. That shared transaction with
 * the inventory module is kept here, in one place, so the till's coupling to it is one seam to
 * replace (by an outbox or a port) rather than a call scattered through every flow.
 */
@Injectable()
export class TillStockService {
  constructor(private readonly inventory: InventoryService) {}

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

  /** Goods coming back on a void or a return; the unit cost the kardex takes them in at. */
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
