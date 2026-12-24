import type { StockMovementType } from '../../supply-chain/entities/stock-movement.entity';
import type { DocumentLot, MovedLot } from './stock-lots.contract';

/** Where a document's stock moves, as far as the document knows. */
export interface StockPlace {
  /** Named on the document: wins. */
  warehouseId?: string | null;
  /** The branch the document was issued at: its default warehouse, or its only one. */
  branchId?: string | null;
}

/** Where and why stock moves, from the document that moves it. */
export interface StockMovementContext {
  /** The document's branch or named warehouse; see `StockLedgerService.resolveWarehouse`. */
  place?: StockPlace;
  /** Defaults: a sale for stock out, a sale return for stock in. */
  type?: StockMovementType;
  reference: string;
  sourceType: string;
  sourceId: string | null;
  /**
   * Whether goods set aside for other documents are off limits (see `StockMove.reservations`).
   * Omitted, the movement type decides.
   */
  reservations?: 'honour' | 'override';
  /** See `StockMove.alreadyLeft`. */
  alreadyLeft?: boolean;
  /**
   * Stock units in one unit of the quantity — the factor the document line froze when it was
   * written (INV-14). Omitted, 1: the quantity is in the product's stock unit.
   */
  stockFactor?: number;
  /**
   * The lots it moves, in the line's unit (V4). Omitted on the way out, the lots that expire first;
   * on a reversal, the lots the reversed document moved.
   */
  lots?: ReadonlyArray<DocumentLot> | null;
  /** The document this movement undoes: a credit note undoes its invoice (V4). */
  reverseOf?: { sourceType: string; sourceId: string };
}

/** What a movement did, for a caller that posts its value and keeps the lots it moved. */
export interface StockMovementOutcome {
  /** Per unit of the caller's quantity. */
  unitCost: number;
  /** In stock units, signed. Empty for a product without lots. */
  lots: MovedLot[];
}
