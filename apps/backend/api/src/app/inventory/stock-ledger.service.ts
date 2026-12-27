import { Injectable, Logger } from '@nestjs/common';
import { EntityManager, QueryFailedError } from 'typeorm';
import { ProductKind, StockMovementType, StockReservationStatus } from '@virtex/shared/types';
import { Product } from './entities/product.entity';
import { StockMovement } from '../supply-chain/entities/stock-movement.entity';
import { StockLevel } from '../supply-chain/entities/stock-level.entity';
import { StockReservation } from './entities/stock-reservation.entity';
import { StockLot } from './entities/stock-lot.entity';
import { Warehouse } from '../supply-chain/entities/warehouse.entity';
import { branchDefaultWarehouseId } from '../organizations/contracts/branch.contract';
import { BadRequestError, NotFoundError } from '../i18n/localized.exception';
import { roundAmount } from '../common/money';
import { isLotTracked, StockLotAllocation, StockLotInput, StockLotMoved, StockReversalOf } from './stock-lot-allocation';

export type { StockLotInput, StockLotMoved, StockReversalOf } from './stock-lot-allocation';
import { firstComeFirstServed } from '../shared/database/first-come-first-served';
import { updateInPlace } from '../shared/database/update-in-place';

/** Quantities are stored to six decimals; anything smaller is rounding, not stock. */
const QUANTITY_EPSILON = 1e-9;

/**
 * Up to how many goods a document waits its turn for, one by one. A ticket's; not those of a count of
 * the whole warehouse, whose thousands of turns PostgreSQL would have to remember all at once — there
 * the rows alone decide, as they do for everyone.
 */
const QUEUED_GOODS = 64;

const roundQuantity = (value: number): number => roundAmount(value, 6);

/** The order every reservation takes its locks in, so two of them cannot deadlock. */
const byProductThenWarehouse = (a: { productId: string; warehouseId: string }, b: { productId: string; warehouseId: string }): number =>
  a.productId === b.productId ? a.warehouseId.localeCompare(b.warehouseId) : a.productId.localeCompare(b.productId);

/** One movement of one product in one warehouse. */
export interface StockMove {
  productId: string;
  warehouseId: string;
  /** Signed: positive in, negative out. */
  quantity: number;
  /** What it is valued at. Omitted, the product's current average cost. */
  unitCost?: number;
  type: StockMovementType;
  /** The human reference: the invoice number, the adjustment number. */
  reference: string;
  /** What produced it — `invoice`, `inventory_adjustment`… — and its id. */
  sourceType: string;
  sourceId: string | null;
  /** When it happened. Omitted, now. */
  date?: Date;
  /**
   * The value the document booked for this movement, signed like the quantity. Omitted, the kardex
   * shows `quantity × unitCost`. State it whenever the posting computed the value itself, so the
   * kardex and the journal entry show the same figure.
   */
  value?: number;
  /**
   * Whether this movement may only take what is not set aside for other documents (INV-07).
   * Omitted, decided by its type: a sale, a transfer, a return to the supplier and a production
   * issue are new demands on the goods and leave the reserved ones alone; a count, a write-off or
   * a correction of a document already issued records what happened and does not wait for anyone.
   * `override` is for the second kind when its type is of the first (an annulment that sends back
   * out goods a rejected credit note had brought in).
   */
  reservations?: 'honour' | 'override';
  /**
   * The lots or serial numbers it moves, for a product tracked by lot or serial (V4); quantities in
   * the stock unit, unsigned, adding up to the movement. Required on the way in, unless `reverseOf`
   * says which lots come back. Omitted on the way out, the lots that expire first (FEFO). Must be
   * empty for a product without lots.
   */
  lots?: ReadonlyArray<StockLotInput>;
  /**
   * The document this movement undoes — the invoice a credit note returns goods of, the receipt a
   * void sends back. Recorded on the kardex line; for a tracked product it moves the very lots that
   * document moved, net of earlier reversals.
   */
  reverseOf?: StockReversalOf;
  /**
   * The goods left before this was recorded: a sale a till rang without connection. The shelf had
   * them, whatever the books said, so the movement is written and the balance may end below zero —
   * which is what says the books were wrong and a count is due — instead of the sale being refused.
   * Neither goods set aside for another document nor a lot the books hold back, let expire or never
   * saw arrive refuses it either: the balance that ends below zero is that lot's too.
   */
  alreadyLeft?: boolean;
}

/** What one movement did: the product after it, the warehouse balance, and the lots it moved. */
export interface StockMoveResult {
  product: Product;
  balanceAfter: number;
  /** One entry per lot moved, signed like the movement; empty for a product without lots. */
  lots: StockLotMoved[];
}

/** The movements that take goods for use, and so only from lots that may be sold (V4). */
const SELLABLE_ONLY_TYPES: ReadonlySet<StockMovementType> = new Set<StockMovementType>([
  'SALE_DISPATCH',
  'TRANSFER_OUT',
  'PRODUCTION_ISSUE',
]);

/**
 * The movement types that are new demands on the goods: they take only what is not reserved for
 * another document. The rest (counts, adjustments, revaluations, goods coming in) are facts.
 */
const DEMANDING_TYPES: ReadonlySet<StockMovementType> = new Set<StockMovementType>([
  'SALE_DISPATCH',
  'TRANSFER_OUT',
  'PURCHASE_RETURN',
  'PRODUCTION_ISSUE',
]);

/** The document that holds a reservation: the pair its stock movements carry, and its number. */
export interface StockDemand {
  sourceType: string;
  sourceId: string;
  reference: string;
}

/** Goods to set aside: how much of a product, in which warehouse. */
export interface StockReservationLine {
  productId: string;
  warehouseId: string;
  quantity: number;
}

/** A warehouse that has promised more than it holds, after a reservation. */
export interface StockShortfall {
  productId: string;
  productName: string;
  warehouseId: string;
  /** What the document asked to set aside. */
  requested: number;
  /** What the warehouse could set aside for it: what it had free. */
  setAside: number;
  /** What the warehouse held when asked. */
  onHand: number;
  /** `requested − setAside`: what has to arrive (a purchase, a transfer) before the promise can be kept. */
  shortfall: number;
}

/** Where a document's stock moves, as far as the document knows. */
export interface StockPlace {
  /** Named on the document: wins. */
  warehouseId?: string | null;
  /** The branch the document was issued at: its default warehouse, or its only one. */
  branchId?: string | null;
}

/**
 * The stock ledger: the only code that changes what a warehouse holds.
 *
 * ## One writer
 *
 * Sales, purchases, the till, credit notes, voided bills, adjustments and transfers each used to
 * move `products.stock` their own way, and only purchases wrote the stock ledger — so the kardex
 * could not explain the balance beside it and there was no balance per warehouse at all. Every one
 * of them now calls `move()`, which in one locked step:
 *
 *   1. locks the product, then the product's row for that warehouse (always in that order, so two
 *      movements of the same product cannot deadlock; a document that moves several says so first,
 *      with `hold()`);
 *   2. refuses to take out more than the warehouse holds — per warehouse, not per company: twelve
 *      units in Santiago do not let Santo Domingo sell one — unless they already left (`alreadyLeft`);
 *   3. refuses, for a new demand (a sale, a transfer, a return to the supplier, a production
 *      issue), to take goods set aside for another document — and consumes the document's own
 *      reservation as its goods leave (INV-07);
 *   4. writes the warehouse balance, the company total on the product, and the ledger line.
 *
 * The three therefore agree by construction: the warehouse balances add up to `products.stock`,
 * and the ledger adds up to each warehouse balance.
 */
@Injectable()
export class StockLedgerService {
  private readonly logger = new Logger(StockLedgerService.name);

  async move(
    manager: EntityManager,
    organizationId: string,
    move: StockMove,
  ): Promise<StockMoveResult> {
    const quantity = roundQuantity(move.quantity);
    const product = await this.lockProduct(manager, organizationId, move.productId);
    if (product.kind === ProductKind.SERVICE) {
      throw new BadRequestError('inventory.service_holds_no_stock', { name: product.name });
    }

    const level = await this.lockLevel(manager, organizationId, product.id, move.warehouseId);
    const before = Number(level.quantityOnHand);
    const after = roundQuantity(before + quantity);
    if (quantity < 0 && after < -QUANTITY_EPSILON && !move.alreadyLeft) {
      const warehouse = await manager.findOne(Warehouse, { where: { id: move.warehouseId, organizationId } });
      throw new BadRequestError('inventory.not_enough_stock_in_warehouse', {
        name: product.name,
        warehouse: warehouse?.name ?? '',
        available: before,
        quantity: Math.abs(quantity),
      });
    }

    if (quantity < 0) {
      // The document's own reservation is what it may take beyond the free stock, and what its
      // goods leaving consume; every other document's stays set aside (INV-07).
      const own = move.sourceId
        ? await this.lockOpenReservation(manager, organizationId, move.sourceType, move.sourceId, product.id, move.warehouseId)
        : null;
      const ownOpen = own ? Number(own.quantityOpen) : 0;
      const reservedForOthers = roundQuantity(Number(level.quantityReserved) - ownOpen);
      const honours = (move.reservations ?? (DEMANDING_TYPES.has(move.type) && !move.alreadyLeft ? 'honour' : 'override')) === 'honour';
      if (honours && reservedForOthers > QUANTITY_EPSILON && after < reservedForOthers - QUANTITY_EPSILON) {
        const warehouse = await manager.findOne(Warehouse, { where: { id: move.warehouseId, organizationId } });
        throw new BadRequestError('inventory.stock_reserved_for_other_documents', {
          name: product.name,
          warehouse: warehouse?.name ?? '',
          available: Math.max(0, roundQuantity(before + ownOpen - Number(level.quantityReserved))),
          reserved: reservedForOthers,
          quantity: Math.abs(quantity),
        });
      }
      if (own) {
        const consumed = Math.min(ownOpen, Math.abs(quantity));
        own.quantityOpen = roundQuantity(ownOpen - consumed);
        own.quantityConsumed = roundQuantity(Number(own.quantityConsumed) + consumed);
        if (own.quantityOpen <= QUANTITY_EPSILON) {
          own.quantityOpen = 0;
          own.status = StockReservationStatus.FULFILLED;
          own.closeReason = 'consumed';
          own.closedAt = new Date();
        }
        await manager.save(StockReservation, own);
        level.quantityReserved = Math.max(0, roundQuantity(Number(level.quantityReserved) - consumed));
      }
    }

    // Lots (V4): which ones move, checked and written under the locks already held.
    let lots: StockLotMoved[] = [];
    if (isLotTracked(product)) {
      if (Math.abs(quantity) > QUANTITY_EPSILON) {
        lots = await StockLotAllocation.apply(manager, {
          organizationId,
          product,
          warehouseId: move.warehouseId,
          warehouseName: async () =>
            (await manager.findOne(Warehouse, { where: { id: move.warehouseId, organizationId } }))?.name ?? '',
          quantity,
          type: move.type,
          sellableOnly: quantity < 0 && SELLABLE_ONLY_TYPES.has(move.type) && !move.reverseOf,
          lots: move.lots,
          reverseOf: move.reverseOf,
          alreadyLeft: move.alreadyLeft === true,
        });
      }
    } else if (move.lots?.length && !move.alreadyLeft) {
      throw new BadRequestError('inventory.product_not_lot_tracked', { name: product.name });
    }

    await updateInPlace(manager, StockLevel, level, { quantityOnHand: after, quantityReserved: level.quantityReserved });

    product.stock = roundQuantity(Number(product.stock) + quantity);
    await manager.save(Product, product);

    // One kardex line per lot (or one line, for a product without lots). A value the document
    // booked is split across them by quantity, the rounding left on the last, so they add up.
    const cost = move.unitCost ?? Number(product.cost);
    const parts: Array<{ lotId: string | null; quantity: number }> = lots.map((lot) => ({ lotId: lot.lotId, quantity: lot.quantity }));
    // The whole of it for a product without lots; what no lot could answer for, of goods that had
    // already left (`alreadyLeft`).
    const unlotted = roundQuantity(quantity - parts.reduce((sum, part) => sum + part.quantity, 0));
    if (parts.length === 0 || Math.abs(unlotted) > QUANTITY_EPSILON) parts.push({ lotId: null, quantity: unlotted });
    let valueLeft = move.value ?? null;
    for (const [index, part] of parts.entries()) {
      let value: number | null = null;
      if (move.value !== undefined && valueLeft !== null) {
        value =
          index === parts.length - 1 || Math.abs(quantity) <= QUANTITY_EPSILON
            ? roundAmount(valueLeft, 2)
            : roundAmount((move.value * part.quantity) / quantity, 2);
        valueLeft = roundAmount(valueLeft - value, 2);
      }
      await manager.save(
        manager.create(StockMovement, {
          productId: product.id,
          organizationId,
          warehouseId: move.warehouseId,
          quantity: part.quantity,
          cost,
          type: move.type,
          reference: move.reference.slice(0, 255),
          sourceType: move.sourceType,
          sourceId: move.sourceId,
          value,
          lotId: part.lotId,
          reversesSourceType: move.reverseOf?.sourceType ?? null,
          reversesSourceId: move.reverseOf?.sourceId ?? null,
          ...(move.date ? { date: move.date } : {}),
        }),
      );
    }

    return { product, balanceAfter: after, lots };
  }

  /**
   * Set goods aside for a document that will take them later (INV-07).
   *
   * Each line adds to the document's open reservation of that product in that warehouse (one row
   * per pair, however many lines name it) and to the warehouse's reserved quantity, under the same
   * locks a movement takes and in product order, so a reservation and a sale of the same goods are
   * serialised. A service holds no stock and is skipped.
   *
   * A reservation is a promise and is never refused for want of stock: the warehouses that now
   * promise more than they hold are returned, for the caller to say so.
   */
  async reserve(
    manager: EntityManager,
    organizationId: string,
    demand: StockDemand,
    lines: ReadonlyArray<StockReservationLine>,
  ): Promise<StockShortfall[]> {
    const wanted = new Map<string, StockReservationLine>();
    for (const line of lines) {
      const quantity = roundQuantity(line.quantity);
      if (!(quantity > 0)) continue;
      const key = `${line.productId}:${line.warehouseId}`;
      const known = wanted.get(key);
      wanted.set(key, { ...line, quantity: roundQuantity((known?.quantity ?? 0) + quantity) });
    }
    const shortfalls: StockShortfall[] = [];
    for (const line of [...wanted.values()].sort(byProductThenWarehouse)) {
      const product = await this.lockProduct(manager, organizationId, line.productId);
      if (product.kind === ProductKind.SERVICE) continue;
      const level = await this.lockLevel(manager, organizationId, product.id, line.warehouseId);
      // Read under the level's lock: no sale or other reservation can take the same units between
      // this reading and the writing below.
      const onHand = Number(level.quantityOnHand);
      const free = Math.max(0, roundQuantity(onHand - Number(level.quantityReserved)));
      const setAside = roundQuantity(Math.min(line.quantity, free));
      if (setAside > QUANTITY_EPSILON) {
        await this.openOrAdd(manager, organizationId, demand, product.id, line.warehouseId, setAside);
        level.quantityReserved = roundQuantity(Number(level.quantityReserved) + setAside);
        await manager.save(StockLevel, level);
      }
      if (line.quantity - setAside > QUANTITY_EPSILON) {
        shortfalls.push({
          productId: product.id,
          productName: product.name,
          warehouseId: line.warehouseId,
          requested: line.quantity,
          setAside,
          onHand,
          shortfall: roundQuantity(line.quantity - setAside),
        });
      }
    }
    return shortfalls;
  }

  /**
   * Add to the document's open row for the pair, or open one: one open row per (document, product,
   * warehouse), as the partial unique index says. The caller holds the product and level locks.
   */
  private async openOrAdd(
    manager: EntityManager,
    organizationId: string,
    demand: StockDemand,
    productId: string,
    warehouseId: string,
    quantity: number,
  ): Promise<void> {
    const row = await this.lockOpenReservation(manager, organizationId, demand.sourceType, demand.sourceId, productId, warehouseId);
    if (row) {
      row.quantity = roundQuantity(Number(row.quantity) + quantity);
      row.quantityOpen = roundQuantity(Number(row.quantityOpen) + quantity);
      row.reference = demand.reference.slice(0, 255);
      await manager.save(StockReservation, row);
      return;
    }
    await manager.save(
      manager.create(StockReservation, {
        organizationId,
        productId,
        warehouseId,
        sourceType: demand.sourceType,
        sourceId: demand.sourceId,
        reference: demand.reference.slice(0, 255),
        quantity,
        quantityOpen: quantity,
        quantityConsumed: 0,
        quantityReleased: 0,
        quantityTransferred: 0,
        status: StockReservationStatus.OPEN,
      }),
    );
  }

  /**
   * Give back what a document still has set aside, in every warehouse: the customer said no, the
   * draft was discarded (`RELEASED`), or the document was issued and took less than it reserved
   * (`FULFILLED`, the rest released). Idempotent: a document with nothing open changes nothing.
   */
  async releaseReservations(
    manager: EntityManager,
    organizationId: string,
    demand: Pick<StockDemand, 'sourceType' | 'sourceId'>,
    outcome: { reason: string; status?: StockReservationStatus.RELEASED | StockReservationStatus.FULFILLED },
  ): Promise<void> {
    const open = await this.openReservationsOf(manager, organizationId, demand);
    for (const reference of open.sort(byProductThenWarehouse)) {
      await this.lockProduct(manager, organizationId, reference.productId);
      const level = await this.lockLevel(manager, organizationId, reference.productId, reference.warehouseId);
      const row = await this.lockOpenReservation(
        manager,
        organizationId,
        demand.sourceType,
        demand.sourceId,
        reference.productId,
        reference.warehouseId,
      );
      if (!row) continue;
      const giveBack = Number(row.quantityOpen);
      row.quantityReleased = roundQuantity(Number(row.quantityReleased) + giveBack);
      row.quantityOpen = 0;
      row.status = outcome.status ?? StockReservationStatus.RELEASED;
      row.closeReason = outcome.reason.slice(0, 40);
      row.closedAt = new Date();
      await manager.save(StockReservation, row);
      level.quantityReserved = Math.max(0, roundQuantity(Number(level.quantityReserved) - giveBack));
      await manager.save(StockLevel, level);
    }
  }

  /**
   * A document's open reservations pass to the document it became — an accepted quote's to the
   * invoice made from it — so the goods stay set aside without a moment in between. The source's
   * rows close as `TRANSFERRED`, the record that it held them; the target holds them in its own
   * rows. The warehouses' reserved quantities do not change.
   */
  async transferReservations(
    manager: EntityManager,
    organizationId: string,
    from: Pick<StockDemand, 'sourceType' | 'sourceId'>,
    to: StockDemand,
  ): Promise<void> {
    const open = await this.openReservationsOf(manager, organizationId, from);
    for (const reference of open.sort(byProductThenWarehouse)) {
      await this.lockProduct(manager, organizationId, reference.productId);
      await this.lockLevel(manager, organizationId, reference.productId, reference.warehouseId);
      const row = await this.lockOpenReservation(manager, organizationId, from.sourceType, from.sourceId, reference.productId, reference.warehouseId);
      if (!row) continue;
      const moving = Number(row.quantityOpen);
      // Closed first: the partial unique index allows one OPEN row per pair, and a document that
      // became itself (never, today) must not trip over its own row.
      row.quantityTransferred = roundQuantity(Number(row.quantityTransferred) + moving);
      row.quantityOpen = 0;
      row.status = StockReservationStatus.TRANSFERRED;
      row.closeReason = 'transferred';
      row.closedAt = new Date();
      await manager.save(StockReservation, row);
      await this.openOrAdd(manager, organizationId, to, row.productId, row.warehouseId, moving);
    }
  }

  /** A document's reservations, open or not, newest last: what it set aside and how it ended. */
  reservationsOf(
    manager: EntityManager,
    organizationId: string,
    demand: Pick<StockDemand, 'sourceType' | 'sourceId'>,
  ): Promise<StockReservation[]> {
    return manager.find(StockReservation, {
      where: { organizationId, sourceType: demand.sourceType, sourceId: demand.sourceId },
      order: { createdAt: 'ASC', id: 'ASC' },
    });
  }

  /**
   * Holds the goods a document moves until its transaction ends, before it moves the first one.
   *
   * Two documents that take the same things in different orders wait for each other for ever, and
   * PostgreSQL ends one of the two: with two products on the ticket, two tills lost sales (R-15). So
   * everything a document takes, it takes in one order, the same for all of them:
   *
   *   1. its goods, all at once and by identifier — here;
   *   2. its fiscal numbers;
   *   3. its places in the journals.
   *
   * A document that moves one product, and nothing before it, need not call this: `move()` holds it.
   */
  async hold(manager: EntityManager, organizationId: string, productIds: Iterable<string | null | undefined>): Promise<void> {
    const ids = [...new Set([...productIds].filter((id): id is string => Boolean(id)))];
    if (ids.length === 0) return;
    if (ids.length <= QUEUED_GOODS) await firstComeFirstServed(manager, ids.map((id) => `goods:${id}`));
    // Sorted by the database, which is who takes the locks. A service has no stock to hold.
    await manager.query(
      `SELECT "id" FROM "products" WHERE "organization_id" = $1 AND "id" = ANY($2::uuid[]) AND "kind" <> $3 ORDER BY "id" FOR NO KEY UPDATE`,
      [organizationId, ids, ProductKind.SERVICE],
    );
  }

  /**
   * A change in value with no change in quantity: a new unit cost.
   *
   * Recorded in the kardex as a `REVALUATION` row of quantity 0 at the warehouse the document
   * names, carrying the value, so the inventory's value history has no unexplained jumps. The cost
   * is one per product, so the value covers every warehouse; the reference says so.
   */
  async recordRevaluation(
    manager: EntityManager,
    organizationId: string,
    revaluation: {
      productId: string;
      warehouseId: string;
      newUnitCost: number;
      value: number;
      reference: string;
      sourceType: string;
      sourceId: string | null;
      date?: Date;
    },
  ): Promise<void> {
    await manager.save(
      manager.create(StockMovement, {
        productId: revaluation.productId,
        organizationId,
        warehouseId: revaluation.warehouseId,
        quantity: 0,
        cost: revaluation.newUnitCost,
        type: 'REVALUATION',
        reference: revaluation.reference.slice(0, 255),
        sourceType: revaluation.sourceType,
        sourceId: revaluation.sourceId,
        value: revaluation.value,
        ...(revaluation.date ? { date: revaluation.date } : {}),
      }),
    );
  }

  /**
   * What one warehouse holds of one product, read under the same locks a movement takes — for a
   * caller that computes a movement from the balance (a stock count) and must not have a sale slip
   * in between the reading and the moving.
   */
  async lockedBalance(
    manager: EntityManager,
    organizationId: string,
    productId: string,
    warehouseId: string,
  ): Promise<{ product: Product; balance: number }> {
    const product = await this.lockProduct(manager, organizationId, productId);
    const level = await this.lockLevel(manager, organizationId, productId, warehouseId);
    return { product, balance: Number(level.quantityOnHand) };
  }

  /**
   * What one warehouse holds of one lot, under the locks a movement takes (product, level, then the
   * lot's level) — for a count by lot (V4). The product is returned for the caller's checks.
   */
  async lockedLotBalance(
    manager: EntityManager,
    organizationId: string,
    productId: string,
    warehouseId: string,
    lotId: string,
  ): Promise<{ product: Product; balance: number }> {
    const product = await this.lockProduct(manager, organizationId, productId);
    await this.lockLevel(manager, organizationId, productId, warehouseId);
    const lot = await manager.findOne(StockLot, { where: { id: lotId, organizationId, productId } });
    if (!lot) throw new BadRequestError('inventory.lot_not_found', { name: product.name, lot: lotId });
    const [row]: Array<{ quantity: string }> = await manager.query(
      `SELECT "quantity_on_hand"::text AS "quantity" FROM "stock_lot_levels"
        WHERE "organization_id" = $1 AND "lot_id" = $2 AND "warehouse_id" = $3 FOR UPDATE`,
      [organizationId, lotId, warehouseId],
    );
    return { product, balance: Number(row?.quantity ?? 0) };
  }

  /** What one warehouse holds of one lot, read without locking (V4). */
  async lotBalance(manager: EntityManager, organizationId: string, lotId: string, warehouseId: string): Promise<number> {
    const [row]: Array<{ quantity: string }> = await manager.query(
      `SELECT "quantity_on_hand"::text AS "quantity" FROM "stock_lot_levels"
        WHERE "organization_id" = $1 AND "lot_id" = $2 AND "warehouse_id" = $3`,
      [organizationId, lotId, warehouseId],
    );
    return Number(row?.quantity ?? 0);
  }

  /** What one warehouse holds of one product, read without locking. */
  async balance(manager: EntityManager, productId: string, warehouseId: string, organizationId?: string): Promise<number> {
    const level = await manager.findOne(StockLevel, {
      where: organizationId ? { productId, warehouseId, organizationId } : { productId, warehouseId },
    });
    return Number(level?.quantityOnHand ?? 0);
  }

  /**
   * The warehouse a document's stock moves in.
   *
   * The one the document names, if it is this company's and open; otherwise its branch's default
   * warehouse, or the branch's only warehouse; otherwise the company's default — created as
   * «Almacén principal» the first time a company without warehouses moves stock, so a company that
   * never set warehouses up keeps working and every movement still has a place.
   */
  async resolveWarehouse(manager: EntityManager, organizationId: string, place: StockPlace = {}): Promise<string> {
    return (await this.findWarehouse(manager, organizationId, place)) ?? (await this.defaultWarehouse(manager, organizationId)).id;
  }

  /**
   * The warehouse a document's stock would move in, by the same rule as `resolveWarehouse`, read
   * without creating anything: null when the company has no warehouse yet (and so holds nothing).
   * For reads that must say where the goods are without changing it — the till's catalogue.
   */
  async findWarehouse(manager: EntityManager, organizationId: string, place: StockPlace = {}): Promise<string | null> {
    if (place.warehouseId) {
      const named = await manager.findOne(Warehouse, { where: { id: place.warehouseId, organizationId } });
      if (!named) throw new BadRequestError('inventory.warehouse_not_found');
      if (!named.isActive) throw new BadRequestError('inventory.warehouse_inactive', { name: named.name });
      return named.id;
    }

    if (place.branchId) {
      const branchDefault = await branchDefaultWarehouseId(manager, organizationId, place.branchId);
      if (branchDefault) {
        const warehouse = await manager.findOne(Warehouse, { where: { id: branchDefault, organizationId, isActive: true } });
        if (warehouse) return warehouse.id;
      }
      const ofBranch = await manager.find(Warehouse, {
        where: { organizationId, branchId: place.branchId, isActive: true },
        select: { id: true },
        take: 2,
      });
      if (ofBranch.length === 1) return ofBranch[0].id;
    }

    const designated = await manager.findOne(Warehouse, { where: { organizationId, isDefault: true }, select: { id: true } });
    if (designated) return designated.id;
    const oldest = await manager.findOne(Warehouse, {
      where: { organizationId, isActive: true },
      order: { createdAt: 'ASC', id: 'ASC' },
      select: { id: true },
    });
    return oldest?.id ?? null;
  }

  /**
   * What each product can still be sold from one warehouse: on hand less what is set aside there,
   * never below zero (INV-07). Products the warehouse has never held are absent, which reads as 0.
   */
  async availableIn(manager: EntityManager, organizationId: string, warehouseId: string): Promise<Map<string, number>> {
    const rows: Array<{ productId: string; available: string }> = await manager.query(
      `SELECT "product_id" AS "productId", GREATEST("quantity_on_hand" - "quantity_reserved", 0)::text AS "available"
         FROM "stock_levels" WHERE "organization_id" = $1 AND "warehouse_id" = $2`,
      [organizationId, warehouseId],
    );
    return new Map(rows.map((row) => [row.productId, Number(row.available)]));
  }

  /** The company's default warehouse, designated or created on first need. */
  async defaultWarehouse(manager: EntityManager, organizationId: string): Promise<Warehouse> {
    const designated = await manager.findOne(Warehouse, { where: { organizationId, isDefault: true } });
    if (designated) return designated;

    const oldest = await manager.findOne(Warehouse, {
      where: { organizationId, isActive: true },
      order: { createdAt: 'ASC', id: 'ASC' },
    });
    // Two first movements of a new company can race to designate one; the unique index lets only
    // one win. Inside a transaction the loser's failure would abort everything after it, so the
    // attempt runs under a savepoint and the loser reads the winner's row instead.
    const inTransaction = manager.queryRunner?.isTransactionActive === true;
    if (inTransaction) await manager.query('SAVEPOINT designate_default_warehouse');
    try {
      let designated: Warehouse;
      if (oldest) {
        oldest.isDefault = true;
        designated = await manager.save(Warehouse, oldest);
      } else {
        designated = await manager.save(
          manager.create(Warehouse, {
            organizationId,
            name: 'Almacén principal',
            code: 'PRINCIPAL',
            isActive: true,
            isDefault: true,
          }),
        );
        this.logger.log(`Almacén principal creado para ${organizationId}.`);
      }
      if (inTransaction) await manager.query('RELEASE SAVEPOINT designate_default_warehouse');
      return designated;
    } catch (error) {
      if (!(error instanceof QueryFailedError)) throw error;
      if (inTransaction) await manager.query('ROLLBACK TO SAVEPOINT designate_default_warehouse');
      const winner = await manager.findOne(Warehouse, { where: { organizationId, isDefault: true } });
      if (winner) return winner;
      throw error;
    }
  }

  private openReservationsOf(
    manager: EntityManager,
    organizationId: string,
    demand: Pick<StockDemand, 'sourceType' | 'sourceId'>,
  ): Promise<StockReservation[]> {
    return manager.find(StockReservation, {
      where: { organizationId, sourceType: demand.sourceType, sourceId: demand.sourceId, status: StockReservationStatus.OPEN },
      select: { id: true, productId: true, warehouseId: true },
    });
  }

  /** The document's open reservation of a product in a warehouse, locked; taken after the level's lock. */
  private lockOpenReservation(
    manager: EntityManager,
    organizationId: string,
    sourceType: string,
    sourceId: string,
    productId: string,
    warehouseId: string,
  ): Promise<StockReservation | null> {
    return manager
      .createQueryBuilder(StockReservation, 'reservation')
      .where('reservation.organizationId = :organizationId', { organizationId })
      .andWhere('reservation.sourceType = :sourceType', { sourceType })
      .andWhere('reservation.sourceId = :sourceId', { sourceId })
      .andWhere('reservation.productId = :productId', { productId })
      .andWhere('reservation.warehouseId = :warehouseId', { warehouseId })
      .andWhere('reservation.status = :status', { status: StockReservationStatus.OPEN })
      .setLock('pessimistic_write')
      .getOne();
  }

  /**
   * `NO KEY`: a document's line refers to its product, and by that alone holds the product's key. Two
   * invoices of one product, saved and then issued, would each wait for the other to let go of it.
   */
  private async lockProduct(manager: EntityManager, organizationId: string, productId: string): Promise<Product> {
    const product = await manager
      .createQueryBuilder(Product, 'product')
      .where('product.id = :productId', { productId })
      .andWhere('product.organizationId = :organizationId', { organizationId })
      .setLock('for_no_key_update')
      .getOne();
    if (!product) {
      throw new NotFoundError('inventory.product_product_id_not_found_organization', { productId });
    }
    return product;
  }

  /** The product's row for the warehouse, created at zero the first time, then locked. */
  private async lockLevel(
    manager: EntityManager,
    organizationId: string,
    productId: string,
    warehouseId: string,
  ): Promise<StockLevel> {
    await manager.query(
      `INSERT INTO "stock_levels" ("organization_id", "product_id", "warehouse_id", "quantity_on_hand")
       VALUES ($1, $2, $3, 0)
       ON CONFLICT ("product_id", "warehouse_id") DO NOTHING`,
      [organizationId, productId, warehouseId],
    );
    const level = await manager
      .createQueryBuilder(StockLevel, 'level')
      .where('level.organizationId = :organizationId', { organizationId })
      .andWhere('level.productId = :productId', { productId })
      .andWhere('level.warehouseId = :warehouseId', { warehouseId })
      .setLock('pessimistic_write')
      .getOne();
    if (!level) throw new NotFoundError('inventory.warehouse_not_found');
    return level;
  }
}
