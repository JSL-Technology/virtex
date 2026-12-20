import type { DocumentLot, MovedLot } from './stock-lots.contract';
import { EntityManager } from 'typeorm';

/** One line of a bill of materials, per unit of output, in the unit the bill states it in. */
export interface BillOfMaterialsLine {
  productId: string;
  quantity: number;
  /** The unit the line is measured in; omitted, the component's own stock unit. */
  unitOfMeasureId?: string | null;
}

/** A component of a released order: what one unit of output takes, in the component's stock unit. */
export interface StockedComponent {
  productId: string;
  quantityPerUnit: number;
}

/** One component a production run consumes: the total quantity, in the component's stock unit. */
export interface ProductionComponentDemand {
  productId: string;
  quantity: number;
  /** The component lots to consume, in its stock unit (V4); omitted, the ones that expire first. */
  lots?: ReadonlyArray<DocumentLot> | null;
}

/** A run of production to bring into stock: what went in, and what came out. */
export interface ProductionRun {
  /** The human reference: `<order number>/<report sequence>`. */
  reference: string;
  /** The production report: the kardex lines and the entry point back to it. */
  sourceId: string;
  /** The accounting date of the entry, in the company's calendar (`YYYY-MM-DD`). */
  date: string;
  finishedProductId: string;
  /** Units of the finished good produced. */
  quantity: number;
  /** Where the finished good enters. Omitted, the company's default warehouse. */
  warehouseId?: string | null;
  /** Where the components leave from. Omitted, the same warehouse as the finished good. */
  componentsWarehouseId?: string | null;
  components: ReadonlyArray<ProductionComponentDemand>;
  /**
   * The lots the finished good enters in, in its stock unit, adding up to `quantity` — required
   * when it is tracked by lot or serial (V4). Its expiry, when it tracks one, is stated here.
   */
  outputLots?: ReadonlyArray<DocumentLot> | null;
}

/** One component as it left the warehouse. */
export interface ProductionIssue {
  productId: string;
  quantity: number;
  unitCost: number;
  value: number;
  /** The component lots consumed, in stock units (V4); empty for a component without lots. */
  lots: ReadonlyArray<MovedLot>;
}

export interface ProductionRunResult {
  warehouseId: string;
  componentsWarehouseId: string;
  /** The value of the components issued, carried into the finished good. */
  materialValue: number;
  /** What each unit of the finished good entered stock at. */
  unitCost: number;
  /** The entry that booked the run; null when the components were worth nothing on the books. */
  journalEntryId: string | null;
  /** The components that held stock and left it; a service holds none and is not issued. */
  issued: ReadonlyArray<ProductionIssue>;
  /** The lots the finished good entered in (V4); empty for a product without lots. */
  outputLots: ReadonlyArray<MovedLot>;
}

/**
 * How Manufacturing turns components into a finished good (audit 2026-11-07, INV-20).
 *
 * Manufacturing knows the order, its bill of materials and how much was produced; Inventory owns
 * what that does to stock — the warehouse balances, the unit costs, the kardex and the entry that
 * values the move. The port takes the caller's manager on purpose, as `GoodsReceiptPort` does: a
 * run that issued its components but never received its output, or posted without moving, is the
 * very drift the audit found, so all of it happens in the caller's transaction or none of it does.
 *
 * Refused, with nothing moved, when a warehouse does not hold enough of a component, when the
 * finished good is a service, or when the company has no inventory account to book it against.
 */
export abstract class ProductionStockPort {
  /**
   * The lines of a bill of materials as the stock will move them: each component once, its
   * quantity per unit of output in the unit the component is stocked in. Used when an order is
   * released, so what the floor is committed to is what the kardex will issue.
   *
   * A line stated in another unit is converted: 500 G of a component kept in kilos is 0.5 KG, two
   * boxes of one packed by 24 are 48 (INV-14). Refused when a component is not the company's
   * product, or a line's unit does not convert to its stock unit — issuing «500» of it as kilos
   * would take a thousand times too much.
   */
  abstract componentsInStockUnits(
    manager: EntityManager,
    organizationId: string,
    lines: ReadonlyArray<BillOfMaterialsLine>,
  ): Promise<StockedComponent[]>;

  abstract recordProduction(
    manager: EntityManager,
    organizationId: string,
    run: ProductionRun,
    actorUserId: string | null,
  ): Promise<ProductionRunResult>;
}
