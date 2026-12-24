import { DocumentLot, MovedLot } from './stock-lots.contract';
import { EntityManager } from 'typeorm';

/** One line of goods arriving from a supplier. */
export interface GoodsReceiptLine {
  productId: string | null;
  quantity: number;
  /** Unit cost in the books' currency, per unit of `quantity`. */
  unitCost: number;
  description: string;
  /**
   * Stock units in one unit of `quantity` — the factor the document line froze (INV-14). Omitted,
   * 1: the line is in the product's stock unit.
   */
  stockFactor?: number;
  /**
   * The lots or serial numbers of the goods, in the line's unit, adding up to its quantity —
   * required for a product tracked by lot or serial (V4).
   */
  lots?: ReadonlyArray<DocumentLot> | null;
}

export interface GoodsReceiptRequest {
  /** The human reference: the order number. */
  reference: string;
  /** What produced it — `purchase_order_receipt` — and its id, for the stock ledger. */
  sourceType: string;
  sourceId: string;
  /** Booking date of the receipt entry (YYYY-MM-DD). */
  date: string;
  lines: ReadonlyArray<GoodsReceiptLine>;
  /** False when the caller already booked the goods itself; stock and cost still move. */
  post?: boolean;
  /**
   * Where the goods arrive: a warehouse the document names, or the branch it was issued at.
   * Omitted, the company's default warehouse.
   */
  place?: { warehouseId?: string | null; branchId?: string | null };
}

export interface GoodsReceiptResult {
  /** The entry Dr Inventory / Cr Goods received not invoiced, or null when nothing was valued. */
  journalEntryId: string | null;
  /** Per line, whether stock moved (false for services and free-text lines). */
  stocked: boolean[];
  /** The warehouse the goods went into; null when nothing was stocked. */
  warehouseId: string | null;
  /** Per line, the lots it brought in (in stock units); empty for a product without lots. */
  lots: MovedLot[][];
}

/** Goods that arrived going back out, because the receipt that brought them in is voided. */
export interface GoodsReturnRequest {
  /** The receipt's number, repeated on the stock ledger and the reversal. */
  reference: string;
  sourceType: string;
  sourceId: string;
  /** Booking date of the reversal (YYYY-MM-DD). */
  date: string;
  reason: string;
  /** The warehouse the receipt put the goods into. */
  warehouseId: string | null;
  /** Where to take them from when the warehouse was not recorded: the document's branch. */
  place?: { warehouseId?: string | null; branchId?: string | null };
  /** Whether the receipt posted an entry: a receipt that booked nothing returns without one. */
  posted: boolean;
  /**
   * Only the lines that moved stock, at the cost they came in at. `lots`, in the line's unit,
   * names what goes back; omitted, the lots the receipt brought in (`reverseOf`).
   */
  lines: ReadonlyArray<{
    productId: string;
    quantity: number;
    unitCost: number;
    stockFactor?: number;
    lots?: ReadonlyArray<DocumentLot> | null;
  }>;
  /** The receipt whose goods go back: its lots are the ones that leave (V4). */
  reverseOf?: { sourceType: string; sourceId: string };
}

/**
 * A supplier's invoice priced goods already received differently from the order they were
 * received at (AP-05). `amount` is the difference in the books' currency for `quantity` units —
 * positive when the bill costs more.
 */
export interface ReceivedCostAdjustment {
  productId: string;
  quantity: number;
  amount: number;
  /** Stock units in one unit of `quantity` (INV-14); omitted, 1. */
  stockFactor?: number;
}

/**
 * How another module brings goods into stock (QA C-07).
 *
 * Purchasing records a delivery; Inventory owns what that means — the stock balance, the unit
 * cost, the stock ledger and the entry that values it. The port is what Purchasing sees, so it
 * never reaches into Inventory's service. It takes the caller's manager on purpose: a receipt that
 * moved stock but did not post, or posted without moving stock, is exactly the drift the receipt
 * exists to prevent, so both happen in the caller's transaction or neither does.
 */
export abstract class GoodsReceiptPort {
  /**
   * Hold the goods a document moves until its transaction ends. Called before anything else the
   * document takes — a fiscal number, an entry — so that two of them never wait for each other;
   * `receiveGoods` and `returnGoods` do it for their own lines.
   */
  abstract holdGoods(manager: EntityManager, organizationId: string, productIds: Iterable<string | null | undefined>): Promise<void>;

  abstract receiveGoods(
    manager: EntityManager,
    organizationId: string,
    receipt: GoodsReceiptRequest,
    actorUserId: string | null,
  ): Promise<GoodsReceiptResult>;

  /**
   * Undo a receipt: the goods leave the warehouse they entered at the cost they entered at, the
   * average cost gives that value back, and a return entry (Dr GRNI / Cr Inventory) books it.
   * Refused — by the stock ledger — when the warehouse no longer holds them: goods already sold
   * cannot be un-received. Returns the return entry's id, or null when nothing was valued.
   */
  abstract returnGoods(
    manager: EntityManager,
    organizationId: string,
    request: GoodsReturnRequest,
    actorUserId: string | null,
  ): Promise<string | null>;

  /**
   * Carry the price differences of received goods into the value of the stock that is still on hand.
   *
   * The receipt valued the goods at the order's price; the invoice says what they cost. For a
   * weighted-average item, the share of those goods still in the warehouse takes its share of the
   * difference into the average cost — so the kardex keeps describing what the inventory account
   * holds. The share already sold cannot be revalued: it is returned, for the caller to book to
   * the cost of sales. Returns the part absorbed into stock and how many units carried it — in the
   * units of `quantity`, so the caller hands them back as they came.
   *
   * Giving a difference back (a negative `amount` with `quantity` the units that absorbed it)
   * comes out in full only while those units are still on hand; otherwise less comes back, and
   * the caller decides what that means. The answers come in the order of the adjustments.
   */
  abstract absorbReceivedCostDifferences(
    manager: EntityManager,
    organizationId: string,
    adjustments: readonly ReceivedCostAdjustment[],
  ): Promise<Array<{ absorbed: number; units: number }>>;
}
