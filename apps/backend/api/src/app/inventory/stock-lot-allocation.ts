import { EntityManager, In } from 'typeorm';
import { Product, TrackingMethod } from './entities/product.entity';
import { StockLot, StockLotStatus } from './entities/stock-lot.entity';
import { StockLotLevel } from './entities/stock-lot-level.entity';
import { StockMovementType } from '../supply-chain/entities/stock-movement.entity';
import { BadRequestError } from '../i18n/localized.exception';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { roundAmount } from '../common/money';
import { DocumentLot, MovedLot } from './contracts/stock-lots.contract';

/** Quantities are stored to six decimals; anything smaller is rounding, not stock. */
export const LOT_QUANTITY_EPSILON = 1e-9;

const roundQuantity = (value: number): number => roundAmount(value, 6);

/** A lot one movement names, in the product's stock unit, unsigned (see `DocumentLot`). */
export type StockLotInput = DocumentLot;

/** A lot one movement moved, signed like the movement: positive in, negative out. */
export type StockLotMoved = MovedLot;

/** The document a movement undoes, as its kardex lines name it. */
export interface StockReversalOf {
  sourceType: string;
  sourceId: string;
}

/** What `allocate` needs to know about the movement. */
export interface LotAllocationRequest {
  organizationId: string;
  product: Product;
  warehouseId: string;
  warehouseName: () => Promise<string>;
  /** Signed. */
  quantity: number;
  type: StockMovementType;
  /**
   * Whether the goods leave for use — a sale, a transfer, a production issue — and so may only come
   * from lots that may be sold. A count, a write-off or a return to the supplier may take any lot.
   */
  sellableOnly: boolean;
  /** The goods left before this was recorded (`StockMove.alreadyLeft`): it is written, never refused. */
  alreadyLeft?: boolean;
  /** What the warehouse holds in all before the movement: its lots add up to it, or to more. */
  onHand: number;
  lots?: ReadonlyArray<StockLotInput>;
  reverseOf?: StockReversalOf;
}

/** A lot to move, chosen and locked, with its signed quantity. */
interface Allocation {
  lot: StockLot;
  quantity: number;
}

/** A product whose stock lives in lots. */
export const isLotTracked = (product: Pick<Product, 'trackingMethod'>): boolean =>
  product.trackingMethod === TrackingMethod.LOT || product.trackingMethod === TrackingMethod.SERIAL_NUMBER;

const isSerial = (product: Pick<Product, 'trackingMethod'>): boolean => product.trackingMethod === TrackingMethod.SERIAL_NUMBER;

const isWhole = (value: number): boolean => Math.abs(value - Math.round(value)) <= LOT_QUANTITY_EPSILON;

const normaliseCode = (code: string): string => code.trim().toUpperCase();

/**
 * Which lots one movement of a lot-tracked product moves, and the writing of their balances (V4).
 *
 * Called only by `StockLedgerService.move`, under the product's and the warehouse level's locks;
 * it takes the lot level locks after those, in lot-id order, so two movements of the same product
 * cannot deadlock. The rules:
 *
 * - **In.** A document that brings goods in names their lots (`inventory.lot_required`): a receipt
 *   states the code printed on the goods, and a lot seen for the first time is created with the
 *   expiry date the document gives — required when the product tracks expiry. A serial number holds
 *   one unit, company wide: a second unit of a serial already in stock is refused.
 * - **Out.** A document that names its lots takes those; one that does not takes the lots that
 *   expire first (FEFO: expiry, then the oldest lot, then the code). A sale, a transfer or a
 *   production issue only takes lots that may be sold — not expired, not held, not recalled — and
 *   says so when it names one that may not; a count, a write-off or a return to the supplier may
 *   take any lot, expired ones first.
 * - **Reversals.** A movement that undoes a document (a credit note, a voided receipt) moves exactly
 *   the lots that document moved, less what earlier reversals of it already moved back: the
 *   customer returns lot A1 because lot A1 is what left.
 * - **What left without the books.** A sale rung without connection took goods the lots here may not
 *   account for. It takes what they do, and the rest belongs to no lot: the warehouse then holds
 *   that much less than its lots add up to, which a count (or that sale's return) puts right without
 *   naming a lot that nobody knew.
 */
export class StockLotAllocation {
  /**
   * Choose the lots, lock their balances in this warehouse, check and write them. Returns what moved,
   * one entry per lot, for the ledger to write one kardex line each. They add up to the movement,
   * save for the part no lot accounts for (see above).
   */
  static async apply(manager: EntityManager, request: LotAllocationRequest): Promise<StockLotMoved[]> {
    const allocations =
      request.quantity > 0 ? await this.inbound(manager, request) : await this.outbound(manager, request);

    // Lock the balances in lot-id order, after the product and level locks the ledger holds.
    const ordered = [...allocations].sort((a, b) => a.lot.id.localeCompare(b.lot.id));
    for (const allocation of ordered) {
      const level = await this.lockLotLevel(manager, request.organizationId, allocation.lot, request.warehouseId);
      const after = roundQuantity(Number(level.quantityOnHand) + allocation.quantity);
      if (after < -LOT_QUANTITY_EPSILON) {
        throw new BadRequestError('inventory.not_enough_lot_stock', {
          name: request.product.name,
          lot: allocation.lot.code,
          warehouse: await request.warehouseName(),
          available: Number(level.quantityOnHand),
          quantity: Math.abs(allocation.quantity),
        });
      }
      if (allocation.quantity > 0 && isSerial(request.product)) {
        await this.assertSerialFree(manager, request, allocation);
      }
      level.quantityOnHand = Math.max(0, after);
      await manager.save(StockLotLevel, level);
    }

    return allocations.map(({ lot, quantity }) => ({
      lotId: lot.id,
      code: lot.code,
      quantity,
      expiryDate: lot.expiryDate,
      manufacturedOn: lot.manufacturedOn,
    }));
  }

  // ── In ──────────────────────────────────────────────────────────────────────────────────────

  private static async inbound(manager: EntityManager, request: LotAllocationRequest): Promise<Allocation[]> {
    const wanted = request.quantity;
    if (request.lots?.length) return this.named(manager, request, wanted);

    const reversible = request.reverseOf ? await this.reversible(manager, request, request.reverseOf, 'in') : [];
    const { allocations, missing } = this.takeFrom(reversible, wanted);
    if (missing <= LOT_QUANTITY_EPSILON) return allocations;
    // Goods that left with no lot come back, or are counted, with none; never more than left so.
    if ((request.reverseOf || request.type === 'ADJUSTMENT') && missing <= (await this.owedToNoLot(manager, request)) + LOT_QUANTITY_EPSILON) {
      return allocations;
    }
    throw new BadRequestError('inventory.lot_required', { name: request.product.name });
  }

  /** How much less the warehouse holds than its lots add up to: what left it without one. */
  private static async owedToNoLot(manager: EntityManager, request: LotAllocationRequest): Promise<number> {
    const { total } = (await manager
      .createQueryBuilder(StockLotLevel, 'level')
      .select('COALESCE(SUM(level.quantityOnHand), 0)', 'total')
      .where('level.organizationId = :organizationId', { organizationId: request.organizationId })
      .andWhere('level.productId = :productId', { productId: request.product.id })
      .andWhere('level.warehouseId = :warehouseId', { warehouseId: request.warehouseId })
      .getRawOne<{ total: string }>()) ?? { total: '0' };
    return Math.max(0, roundQuantity(Number(total) - request.onHand));
  }

  // ── Out ─────────────────────────────────────────────────────────────────────────────────────

  private static async outbound(manager: EntityManager, request: LotAllocationRequest): Promise<Allocation[]> {
    const wanted = Math.abs(request.quantity);
    if (request.alreadyLeft) return this.alreadyGone(manager, request, wanted);
    if (request.lots?.length) {
      const named = await this.named(manager, request, wanted);
      const today = request.sellableOnly ? await organizationToday(manager, request.organizationId) : null;
      for (const allocation of named) this.assertMayLeave(request, allocation.lot, today);
      return named.map((allocation) => ({ ...allocation, quantity: -allocation.quantity }));
    }

    const allocations: Allocation[] = [];
    let missing = wanted;
    if (request.reverseOf) {
      // What the document brought in and has not yet gone back, in this warehouse first.
      const reversible = await this.reversible(manager, request, request.reverseOf, 'out');
      const taken = this.takeFrom(reversible, wanted);
      allocations.push(...taken.allocations.map((allocation) => ({ ...allocation, quantity: -allocation.quantity })));
      missing = taken.missing;
    }
    if (missing > LOT_QUANTITY_EPSILON && isSerial(request.product)) {
      // A serial number is always named: the customer leaves with that unit, not with any.
      throw new BadRequestError('inventory.serial_required', { name: request.product.name });
    }
    if (missing > LOT_QUANTITY_EPSILON) {
      const today = await organizationToday(manager, request.organizationId);
      const fefo = await this.fefo(manager, request, today, new Set(allocations.map((a) => a.lot.id)));
      const taken = this.takeFrom(fefo, missing);
      allocations.push(...taken.allocations.map((allocation) => ({ ...allocation, quantity: -allocation.quantity })));
      if (taken.missing > LOT_QUANTITY_EPSILON) {
        throw new BadRequestError('inventory.not_enough_sellable_lots', {
          name: request.product.name,
          warehouse: await request.warehouseName(),
          available: roundQuantity(wanted - taken.missing),
          quantity: wanted,
        });
      }
    }
    return allocations;
  }

  /**
   * The lots goods that already left came from, as far as the books can say: the ones the document
   * names, up to what they hold here; none named, the ones that expire first, those that could be
   * sold before those that could not. A serial number is never guessed.
   */
  private static async alreadyGone(manager: EntityManager, request: LotAllocationRequest, wanted: number): Promise<Allocation[]> {
    const today = await organizationToday(manager, request.organizationId);
    const held = await this.fefo(manager, { ...request, sellableOnly: false }, today, new Set());
    let from: Array<{ lot: StockLot; available: number }>;
    if (request.lots?.length || isSerial(request.product)) {
      const asked = new Map<string, number>();
      for (const { lotId, code, quantity } of request.lots ?? []) {
        const name = lotId ?? normaliseCode(code ?? '');
        asked.set(name, roundQuantity((asked.get(name) ?? 0) + Number(quantity)));
      }
      from = held.map(({ lot, available }) => ({ lot, available: Math.min(available, asked.get(lot.id) ?? asked.get(lot.code) ?? 0) }));
    } else {
      const sellable = await this.fefo(manager, { ...request, sellableOnly: true }, today, new Set());
      const first = new Set(sellable.map(({ lot }) => lot.id));
      from = [...sellable, ...held.filter(({ lot }) => !first.has(lot.id))];
    }
    return this.takeFrom(from, wanted).allocations.map((allocation) => ({ ...allocation, quantity: -allocation.quantity }));
  }

  /**
   * The lots of the product this warehouse holds, in the order they should leave: expiry date (none
   * last), then the oldest lot, then the code. For a new demand only the lots that may be sold.
   */
  private static async fefo(
    manager: EntityManager,
    request: LotAllocationRequest,
    today: string,
    skip: ReadonlySet<string>,
  ): Promise<Array<{ lot: StockLot; available: number }>> {
    const query = manager
      .createQueryBuilder(StockLotLevel, 'level')
      .innerJoinAndSelect('level.lot', 'lot')
      .where('level.organizationId = :organizationId', { organizationId: request.organizationId })
      .andWhere('level.productId = :productId', { productId: request.product.id })
      .andWhere('level.warehouseId = :warehouseId', { warehouseId: request.warehouseId })
      .andWhere('level.quantityOnHand > 0')
      .orderBy('lot.expiryDate', 'ASC', 'NULLS LAST')
      .addOrderBy('lot.createdAt', 'ASC')
      .addOrderBy('lot.code', 'ASC');
    if (request.sellableOnly) {
      query
        .andWhere('lot.status = :active', { active: StockLotStatus.ACTIVE })
        .andWhere('(lot.expiryDate IS NULL OR lot.expiryDate >= :today)', { today });
    }
    const levels = await query.getMany();
    return levels
      .filter((level) => level.lot && !skip.has(level.lotId))
      .map((level) => ({ lot: level.lot as StockLot, available: Number(level.quantityOnHand) }));
  }

  /** A lot a document named for goods leaving: refused, for a new demand, if it may not be sold. */
  private static assertMayLeave(request: LotAllocationRequest, lot: StockLot, today: string | null): void {
    // A transfer that names a held, recalled or expired lot is moving it aside — to a quarantine
    // area, back to the supplier's dock — not using it: allowed. Only FEFO skips such lots for it.
    if (!request.sellableOnly || request.type === 'TRANSFER_OUT') return;
    const params = { name: request.product.name, lot: lot.code };
    if (lot.status === StockLotStatus.RECALLED) throw new BadRequestError('inventory.lot_recalled', params);
    if (lot.status === StockLotStatus.QUARANTINE) throw new BadRequestError('inventory.lot_in_quarantine', params);
    if (today && lot.expiryDate && lot.expiryDate < today) {
      throw new BadRequestError('inventory.lot_expired', { ...params, expiry: lot.expiryDate });
    }
  }

  // ── Lots a document names ───────────────────────────────────────────────────────────────────

  /** The lots a document named, found or (on the way in) created, adding up to the movement. */
  private static async named(manager: EntityManager, request: LotAllocationRequest, wanted: number): Promise<Allocation[]> {
    const inbound = request.quantity > 0;
    const byLot = new Map<string, Allocation>();
    let total = 0;
    for (const input of request.lots ?? []) {
      const quantity = roundQuantity(Number(input.quantity));
      if (!(quantity > 0)) throw new BadRequestError('inventory.lot_quantity_positive', { name: request.product.name });
      if (isSerial(request.product) && !isWhole(quantity)) {
        throw new BadRequestError('inventory.serial_whole_units', { name: request.product.name });
      }
      const lot = await this.resolveLot(manager, request, input, inbound);
      const known = byLot.get(lot.id);
      byLot.set(lot.id, { lot, quantity: roundQuantity((known?.quantity ?? 0) + quantity) });
      total = roundQuantity(total + quantity);
    }
    if (Math.abs(total - wanted) > 1e-6) {
      throw new BadRequestError('inventory.lot_quantities_mismatch', {
        name: request.product.name,
        lots: total,
        quantity: wanted,
      });
    }
    if (isSerial(request.product)) {
      for (const { lot, quantity } of byLot.values()) {
        if (quantity > 1 + LOT_QUANTITY_EPSILON) {
          throw new BadRequestError('inventory.serial_one_unit', { name: request.product.name, serial: lot.code });
        }
      }
    }
    return [...byLot.values()];
  }

  /**
   * A lot named by id or by code. On the way in a code seen for the first time creates the lot; a
   * code already known keeps its dates, and a document that states a different expiry is refused —
   * two expiries cannot share one code. On the way out the lot must exist.
   */
  private static async resolveLot(
    manager: EntityManager,
    request: LotAllocationRequest,
    input: StockLotInput,
    inbound: boolean,
  ): Promise<StockLot> {
    const { organizationId, product } = request;
    if (input.lotId) {
      const lot = await manager.findOne(StockLot, { where: { id: input.lotId, organizationId, productId: product.id } });
      if (!lot) throw new BadRequestError('inventory.lot_not_found', { name: product.name, lot: input.code ?? input.lotId });
      return lot;
    }
    const code = normaliseCode(input.code ?? '');
    if (!code) throw new BadRequestError('inventory.lot_code_required', { name: product.name });
    if (code.length > 80) throw new BadRequestError('inventory.lot_code_too_long', { name: product.name, max: 80 });

    const existing = await manager.findOne(StockLot, { where: { organizationId, productId: product.id, code } });
    if (existing) {
      if (inbound && input.expiryDate && existing.expiryDate && input.expiryDate !== existing.expiryDate) {
        throw new BadRequestError('inventory.lot_expiry_mismatch', {
          name: product.name,
          lot: code,
          expiry: existing.expiryDate,
          given: input.expiryDate,
        });
      }
      if (inbound && !existing.expiryDate && input.expiryDate) {
        existing.expiryDate = input.expiryDate;
        await manager.save(StockLot, existing);
      }
      if (inbound && product.tracksExpiry && !existing.expiryDate) {
        throw new BadRequestError('inventory.lot_expiry_required', { name: product.name, lot: code });
      }
      return existing;
    }
    if (!inbound) throw new BadRequestError('inventory.lot_not_found', { name: product.name, lot: code });
    if (product.tracksExpiry && !input.expiryDate) {
      throw new BadRequestError('inventory.lot_expiry_required', { name: product.name, lot: code });
    }
    if (input.expiryDate && input.manufacturedOn && input.manufacturedOn > input.expiryDate) {
      throw new BadRequestError('inventory.lot_made_after_expiry', { name: product.name, lot: code });
    }

    // Two receipts of the same new lot at once: the unique index lets one insert win, and the other
    // reads the winner's row.
    await manager.query(
      `INSERT INTO "stock_lots" ("organization_id", "product_id", "code", "expiry_date", "manufactured_on")
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT ("organization_id", "product_id", "code") DO NOTHING`,
      [organizationId, product.id, code, input.expiryDate ?? null, input.manufacturedOn ?? null],
    );
    const created = await manager.findOne(StockLot, { where: { organizationId, productId: product.id, code } });
    if (!created) throw new BadRequestError('inventory.lot_not_found', { name: product.name, lot: code });
    return created;
  }

  // ── Reversals ───────────────────────────────────────────────────────────────────────────────

  /**
   * The lots a reversal can still move: what the original document moved the other way, by lot,
   * less what its earlier reversals moved back. `in` for goods coming back (the document took them
   * out), `out` for goods going back (the document brought them in) — those from this warehouse.
   */
  private static async reversible(
    manager: EntityManager,
    request: LotAllocationRequest,
    of: StockReversalOf,
    direction: 'in' | 'out',
  ): Promise<Array<{ lot: StockLot; available: number }>> {
    const params: unknown[] = [request.organizationId, request.product.id, of.sourceType, of.sourceId];
    const warehouseFilter = direction === 'out' ? `AND m."warehouse_id" = $5` : '';
    if (direction === 'out') params.push(request.warehouseId);
    // In the order the document took them — the lot that expires first, first — so that the same
    // partial return always gives back the same lots, whatever order the rows were written in.
    const rows: Array<{ lotId: string; net: string }> = await manager.query(
      `SELECT m."lot_id" AS "lotId", SUM(m."quantity")::text AS "net"
         FROM "stock_movements" m
         JOIN "stock_lots" lot ON lot."id" = m."lot_id"
        WHERE m."organization_id" = $1 AND m."product_id" = $2 AND m."lot_id" IS NOT NULL
          AND ((m."source_type" = $3 AND m."source_id" = $4)
            OR (m."reverses_source_type" = $3 AND m."reverses_source_id" = $4))
          ${warehouseFilter}
        GROUP BY m."lot_id", lot."expiry_date", lot."created_at", lot."code"
        ORDER BY lot."expiry_date" ASC NULLS LAST, lot."created_at" ASC, lot."code" ASC`,
      params,
    );
    // The document moved −10 of A1 and a reversal already brought back +4: 6 can still come back.
    const remaining = rows
      .map((row) => ({ lotId: row.lotId, available: roundQuantity(direction === 'in' ? -Number(row.net) : Number(row.net)) }))
      .filter((row) => row.available > LOT_QUANTITY_EPSILON);
    if (!remaining.length) return [];
    const lots = await manager.find(StockLot, { where: { id: In(remaining.map((row) => row.lotId)) } });
    const byId = new Map(lots.map((lot) => [lot.id, lot]));
    return remaining
      .filter((row) => byId.has(row.lotId))
      .map((row) => ({ lot: byId.get(row.lotId) as StockLot, available: row.available }));
  }

  /** Take `wanted` from the candidates in order; what could not be covered is `missing`. */
  private static takeFrom(
    candidates: ReadonlyArray<{ lot: StockLot; available: number }>,
    wanted: number,
  ): { allocations: Allocation[]; missing: number } {
    const allocations: Allocation[] = [];
    let missing = roundQuantity(wanted);
    for (const candidate of candidates) {
      if (missing <= LOT_QUANTITY_EPSILON) break;
      const take = roundQuantity(Math.min(candidate.available, missing));
      if (take <= LOT_QUANTITY_EPSILON) continue;
      allocations.push({ lot: candidate.lot, quantity: take });
      missing = roundQuantity(missing - take);
    }
    return { allocations, missing: Math.max(0, missing) };
  }

  // ── Balances ────────────────────────────────────────────────────────────────────────────────

  /** A serial number in stock anywhere already holds its one unit: a second is refused. */
  private static async assertSerialFree(manager: EntityManager, request: LotAllocationRequest, allocation: Allocation): Promise<void> {
    const [row]: Array<{ held: string }> = await manager.query(
      `SELECT COALESCE(SUM("quantity_on_hand"), 0)::text AS "held"
         FROM "stock_lot_levels" WHERE "organization_id" = $1 AND "lot_id" = $2`,
      [request.organizationId, allocation.lot.id],
    );
    if (Number(row?.held ?? 0) > LOT_QUANTITY_EPSILON) {
      throw new BadRequestError('inventory.serial_already_in_stock', {
        name: request.product.name,
        serial: allocation.lot.code,
      });
    }
  }

  /** The lot's row for the warehouse, created at zero the first time, then locked. */
  private static async lockLotLevel(
    manager: EntityManager,
    organizationId: string,
    lot: StockLot,
    warehouseId: string,
  ): Promise<StockLotLevel> {
    await manager.query(
      `INSERT INTO "stock_lot_levels" ("organization_id", "lot_id", "product_id", "warehouse_id", "quantity_on_hand")
       VALUES ($1, $2, $3, $4, 0)
       ON CONFLICT ("lot_id", "warehouse_id") DO NOTHING`,
      [organizationId, lot.id, lot.productId, warehouseId],
    );
    const level = await manager
      .createQueryBuilder(StockLotLevel, 'level')
      .where('level.organizationId = :organizationId', { organizationId })
      .andWhere('level.lotId = :lotId', { lotId: lot.id })
      .andWhere('level.warehouseId = :warehouseId', { warehouseId })
      .setLock('pessimistic_write')
      .getOne();
    if (!level) throw new BadRequestError('inventory.lot_not_found', { name: lot.code, lot: lot.code });
    return level;
  }
}
