import { Injectable, Logger } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { StockLotEventKind, StockLotStatus, StockPartyKind, StockMovementType } from '@virtex/shared/types';
import { StockLot } from './entities/stock-lot.entity';
import { StockLotEvent } from './entities/stock-lot-event.entity';
import { Product } from './entities/product.entity';
import { StockDocumentParty, StockDocumentRegistry } from '../contracts/stock-documents/stock-document.contract';
import { StockLedgerService } from './stock-ledger.service';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { BadRequestError, ConflictError, NotFoundError } from '../i18n/localized.exception';
import { roundAmount } from '../common/money';
import { CorrectStockLotDto, StockLotStatusChangeDto, StockLotsQueryDto } from './dto/stock-lot.dto';

const roundQuantity = (value: number): number => roundAmount(value, 6);

/** One lot as the lot list shows it. */
export interface StockLotRow {
  id: string;
  productId: string;
  sku: string | null;
  productName: string;
  trackingMethod: 'LOT' | 'SERIAL_NUMBER';
  code: string;
  expiryDate: string | null;
  manufacturedOn: string | null;
  status: StockLotStatus;
  statusReason: string | null;
  /** In the warehouse asked for, or company-wide. */
  quantityOnHand: number;
  /** Days until the expiry date, negative once past; null for a lot that does not expire. */
  daysToExpiry: number | null;
  expired: boolean;
  createdAt: string;
}

/** A kardex line of one lot, with the document's counterparty when its module describes it. */
export interface StockLotMovementRow {
  id: string;
  date: string;
  type: StockMovementType;
  warehouseId: string;
  warehouseName: string;
  reference: string;
  sourceType: string | null;
  sourceId: string | null;
  quantity: number;
  party: Pick<StockDocumentParty, 'number' | 'partyKind' | 'partyId' | 'partyName' | 'partyEmail' | 'partyPhone'> | null;
}

/** Who received or supplied a lot, and how much, net of returns. */
export interface StockLotPartySummary {
  partyKind: StockPartyKind;
  partyId: string | null;
  partyName: string;
  partyEmail: string | null;
  partyPhone: string | null;
  quantity: number;
  documents: string[];
}

/** A lot linked to this one through production: consumed into it, or made from it. */
export interface LinkedLot {
  lotId: string;
  code: string;
  productId: string;
  productName: string;
  quantity: number;
  reference: string;
}

/** Everything a recall needs to know about one lot, from the kardex alone. */
export interface StockLotTrace {
  lot: StockLotRow;
  balances: Array<{ warehouseId: string; warehouseName: string; quantity: number }>;
  movements: StockLotMovementRow[];
  /** Backward: who the lot came from. */
  suppliers: StockLotPartySummary[];
  /** Forward: who has it, net of what they returned. */
  customers: StockLotPartySummary[];
  /** Backward through production: the component lots this lot was made from. */
  components: LinkedLot[];
  /** Forward through production: the finished lots made from this lot. */
  derived: LinkedLot[];
  events: Array<{
    kind: StockLotEventKind;
    statusBefore: StockLotStatus;
    statusAfter: StockLotStatus;
    reason: string;
    details: Record<string, unknown> | null;
    actorUserId: string | null;
    occurredAt: string;
  }>;
  /** What has left the company and not come back: what a recall has to bring back. */
  quantityWithCustomers: number;
}

/** The movement types that hand goods to a customer, and those that bring them back. */
const TO_CUSTOMER = new Set(['SALE_DISPATCH']);
const FROM_CUSTOMER = new Set(['SALE_RETURN']);
const FROM_SUPPLIER = new Set(['PURCHASE_RECEIPT']);
const TO_SUPPLIER = new Set(['PURCHASE_RETURN']);

/**
 * Lots and serial numbers: what is held of each, what expires, where each went, and the decisions
 * about them — hold, release, recall (V4). The movements themselves are the stock ledger's
 * (`StockLedgerService.move`); this reads them and changes only a lot's standing and dates.
 */
@Injectable()
export class StockLotsService {
  private readonly logger = new Logger(StockLotsService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly documents: StockDocumentRegistry,
    private readonly ledger: StockLedgerService,
  ) {}

  async findAll(organizationId: string, query: StockLotsQueryDto) {
    const limit = Math.min(query.limit ?? 50, 500);
    const current = Math.max(query.page ?? 1, 1);
    const offset = (current - 1) * limit;
    const today = await organizationToday(this.dataSource.manager, organizationId);

    const params: unknown[] = [organizationId];
    const where = [`lot."organization_id" = $1`];
    const add = (sql: (n: number) => string, value: unknown) => {
      params.push(value);
      where.push(sql(params.length));
    };
    if (query.productId) add((n) => `lot."product_id" = $${n}`, query.productId);
    if (query.status) add((n) => `lot."status" = $${n}`, query.status);
    if (query.expiringBefore) add((n) => `lot."expiry_date" IS NOT NULL AND lot."expiry_date" <= $${n}::date`, query.expiringBefore);
    if (query.search?.trim()) {
      add((n) => `(lot."code" ILIKE $${n} OR p."name" ILIKE $${n} OR p."sku" ILIKE $${n})`, `%${query.search.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    }
    const levelScope = query.warehouseId ? `AND lvl."warehouse_id" = $${params.push(query.warehouseId)}` : '';
    const onHand = `COALESCE((SELECT SUM(lvl."quantity_on_hand") FROM "stock_lot_levels" lvl
                               WHERE lvl."lot_id" = lot."id" ${levelScope}), 0)`;
    // A lot that holds nothing (sold out, written off) is history: listed only when asked for.
    if (!query.includeEmpty) where.push(`${onHand} > 0`);
    params.push(today);
    const todayParam = `$${params.length}::date`;

    const from = `FROM "stock_lots" lot JOIN "products" p ON p."id" = lot."product_id" WHERE ${where.join(' AND ')}`;
    const [rows, [count]] = await Promise.all([
      this.dataSource.query(
        `SELECT lot."id", lot."product_id" AS "productId", p."sku", p."name" AS "productName",
                p."trackingMethod" AS "trackingMethod", lot."code", lot."expiry_date"::text AS "expiryDate",
                lot."manufactured_on"::text AS "manufacturedOn", lot."status", lot."status_reason" AS "statusReason",
                ${onHand}::text AS "quantityOnHand",
                (lot."expiry_date" - ${todayParam}) AS "daysToExpiry", lot."created_at" AS "createdAt"
           ${from}
          ORDER BY lot."expiry_date" ASC NULLS LAST, lot."created_at" ASC, lot."code" ASC
          LIMIT ${limit} OFFSET ${offset}`,
        params,
      ),
      // Without today's date, the last parameter: the count does not use it.
      this.dataSource.query(`SELECT COUNT(*)::int AS "count" FROM (SELECT ${onHand} AS "held" ${from}) counted`, params.slice(0, -1)),
    ]);
    const items = rows.map((row: Record<string, unknown>) => toRow(row));
    const total = Number(count?.count ?? 0);
    return { items, total, page: current, limit, pages: Math.max(1, Math.ceil(total / limit)) };
  }

  /** The lots of one product a document may take from one warehouse, in FEFO order: the lot picker. */
  /**
   * With no warehouse named, the one a document of `branchId` would move its stock in — by the
   * ledger's own rule — so the picker offers exactly the lots the document can take.
   */
  async available(
    organizationId: string,
    productId: string,
    named: string | undefined,
    sellableOnly: boolean,
    branchId?: string,
  ) {
    const warehouseId =
      named ?? (await this.ledger.findWarehouse(this.dataSource.manager, organizationId, { branchId })) ?? undefined;
    const today = await organizationToday(this.dataSource.manager, organizationId);
    const params: unknown[] = [organizationId, productId, today];
    const warehouseClause = warehouseId ? `AND lvl."warehouse_id" = $${params.push(warehouseId)}` : '';
    const sellable = sellableOnly
      ? `AND lot."status" = 'ACTIVE' AND (lot."expiry_date" IS NULL OR lot."expiry_date" >= $3::date)`
      : '';
    const rows: Array<Record<string, unknown>> = await this.dataSource.query(
      `SELECT lot."id", lot."product_id" AS "productId", p."sku", p."name" AS "productName",
              p."trackingMethod" AS "trackingMethod", lot."code", lot."expiry_date"::text AS "expiryDate",
              lot."manufactured_on"::text AS "manufacturedOn", lot."status", lot."status_reason" AS "statusReason",
              SUM(lvl."quantity_on_hand")::text AS "quantityOnHand",
              (lot."expiry_date" - $3::date) AS "daysToExpiry", lot."created_at" AS "createdAt"
         FROM "stock_lots" lot
         JOIN "products" p ON p."id" = lot."product_id"
         JOIN "stock_lot_levels" lvl ON lvl."lot_id" = lot."id" AND lvl."quantity_on_hand" > 0 ${warehouseClause}
        WHERE lot."organization_id" = $1 AND lot."product_id" = $2 ${sellable}
        GROUP BY lot."id", p."id"
        ORDER BY lot."expiry_date" ASC NULLS LAST, lot."created_at" ASC, lot."code" ASC
        LIMIT 500`,
      params,
    );
    return rows.map(toRow);
  }

  async findOne(id: string, organizationId: string): Promise<StockLotTrace> {
    return this.trace(id, organizationId);
  }

  /**
   * Backward and forward from one lot, from the kardex: where it came from, where each unit is now,
   * who received it net of returns, and — through production — what it was made from and what was
   * made from it. One query per direction; the documents' modules name the counterparties.
   */
  async trace(id: string, organizationId: string): Promise<StockLotTrace> {
    const manager = this.dataSource.manager;
    const lot = await this.lotRow(manager, id, organizationId);

    const [balances, movementRows, eventRows] = await Promise.all([
      manager.query(
        `SELECT lvl."warehouse_id" AS "warehouseId", w."name" AS "warehouseName", lvl."quantity_on_hand"::text AS "quantity"
           FROM "stock_lot_levels" lvl JOIN "warehouses" w ON w."id" = lvl."warehouse_id"
          WHERE lvl."organization_id" = $1 AND lvl."lot_id" = $2 AND lvl."quantity_on_hand" <> 0
          ORDER BY w."name"`,
        [organizationId, id],
      ),
      manager.query(
        `SELECT m."id", m."date", m."type", m."warehouse_id" AS "warehouseId", w."name" AS "warehouseName",
                m."reference", m."source_type" AS "sourceType", m."source_id" AS "sourceId", m."quantity"::text AS "quantity"
           FROM "stock_movements" m JOIN "warehouses" w ON w."id" = m."warehouse_id"
          WHERE m."organization_id" = $1 AND m."lot_id" = $2
          ORDER BY m."date", m."id"`,
        [organizationId, id],
      ),
      manager.find(StockLotEvent, { where: { organizationId, lotId: id }, order: { occurredAt: 'ASC', id: 'ASC' } }),
    ]);

    const parties = await this.documents.describe(
      manager,
      organizationId,
      movementRows
        .filter((row: Record<string, unknown>) => row['sourceType'] && row['sourceId'])
        .map((row: Record<string, unknown>) => ({ sourceType: row['sourceType'] as string, sourceId: row['sourceId'] as string })),
    );

    const movements: StockLotMovementRow[] = movementRows.map((row: Record<string, unknown>) => {
      const party = row['sourceType'] && row['sourceId'] ? parties.get(`${row['sourceType']}:${row['sourceId']}`) : undefined;
      return {
        id: row['id'] as string,
        date: new Date(row['date'] as string).toISOString(),
        type: row['type'] as string,
        warehouseId: row['warehouseId'] as string,
        warehouseName: row['warehouseName'] as string,
        reference: row['reference'] as string,
        sourceType: (row['sourceType'] as string | null) ?? null,
        sourceId: (row['sourceId'] as string | null) ?? null,
        quantity: Number(row['quantity']),
        party: party
          ? {
              number: party.number,
              partyKind: party.partyKind,
              partyId: party.partyId,
              partyName: party.partyName,
              partyEmail: party.partyEmail,
              partyPhone: party.partyPhone,
            }
          : null,
      };
    });

    const customers = summarise(movements, 'customer', (m) =>
      TO_CUSTOMER.has(m.type) ? -m.quantity : FROM_CUSTOMER.has(m.type) ? -m.quantity : 0,
    );
    const suppliers = summarise(movements, 'supplier', (m) =>
      FROM_SUPPLIER.has(m.type) ? m.quantity : TO_SUPPLIER.has(m.type) ? m.quantity : 0,
    );
    const quantityWithCustomers = roundQuantity(
      movements.reduce((sum, m) => sum + (TO_CUSTOMER.has(m.type) || FROM_CUSTOMER.has(m.type) ? -m.quantity : 0), 0),
    );

    const [components, derived] = await Promise.all([
      this.linkedThroughProduction(manager, organizationId, id, 'components'),
      this.linkedThroughProduction(manager, organizationId, id, 'derived'),
    ]);

    return {
      lot,
      balances: balances.map((row: Record<string, unknown>) => ({
        warehouseId: row['warehouseId'] as string,
        warehouseName: row['warehouseName'] as string,
        quantity: Number(row['quantity']),
      })),
      movements,
      suppliers,
      customers,
      components,
      derived,
      events: eventRows.map((event) => ({
        kind: event.kind,
        statusBefore: event.statusBefore,
        statusAfter: event.statusAfter,
        reason: event.reason,
        details: event.details,
        actorUserId: event.actorUserId,
        occurredAt: event.occurredAt.toISOString(),
      })),
      quantityWithCustomers,
    };
  }

  /** Hold a lot: nothing more of it is sold, transferred or issued to production until released. */
  quarantine(id: string, organizationId: string, dto: StockLotStatusChangeDto, actorUserId: string | null) {
    return this.changeStatus(id, organizationId, actorUserId, dto.reason, StockLotEventKind.QUARANTINED, [StockLotStatus.ACTIVE], StockLotStatus.QUARANTINE);
  }

  /** Release a held lot back to sale. A recalled lot is not released: a recall is final. */
  release(id: string, organizationId: string, dto: StockLotStatusChangeDto, actorUserId: string | null) {
    return this.changeStatus(id, organizationId, actorUserId, dto.reason, StockLotEventKind.RELEASED, [StockLotStatus.QUARANTINE], StockLotStatus.ACTIVE);
  }

  /**
   * Recall a lot: withdrawn from sale for good, at once, and the trace that says who has it. Its
   * goods can still be counted, written off or sent back to the supplier.
   */
  async recall(id: string, organizationId: string, dto: StockLotStatusChangeDto, actorUserId: string | null): Promise<StockLotTrace> {
    await this.changeStatus(
      id,
      organizationId,
      actorUserId,
      dto.reason,
      StockLotEventKind.RECALLED,
      [StockLotStatus.ACTIVE, StockLotStatus.QUARANTINE],
      StockLotStatus.RECALLED,
    );
    return this.trace(id, organizationId);
  }

  /**
   * Correct a lot's dates — the supplier's certificate says otherwise than what was typed at the
   * receipt. Recorded with its reason; the lot's movements do not change.
   */
  async correct(id: string, organizationId: string, dto: CorrectStockLotDto, actorUserId: string | null): Promise<StockLotTrace> {
    await this.dataSource.transaction(async (manager) => {
      const lot = await this.lockLot(manager, id, organizationId);
      const product = await manager.findOne(Product, { where: { id: lot.productId, organizationId }, select: ['id', 'name', 'tracksExpiry'] });
      const expiryDate = dto.expiryDate === undefined ? lot.expiryDate : dto.expiryDate ? dto.expiryDate.slice(0, 10) : null;
      const manufacturedOn = dto.manufacturedOn === undefined ? lot.manufacturedOn : dto.manufacturedOn ? dto.manufacturedOn.slice(0, 10) : null;
      if (product?.tracksExpiry && !expiryDate) {
        throw new BadRequestError('inventory.lot_expiry_required', { name: product.name, lot: lot.code });
      }
      if (expiryDate && manufacturedOn && manufacturedOn > expiryDate) {
        throw new BadRequestError('inventory.lot_made_after_expiry', { name: product?.name ?? '', lot: lot.code });
      }
      if (expiryDate === lot.expiryDate && manufacturedOn === lot.manufacturedOn) return;
      const details = {
        expiryDate: { before: lot.expiryDate, after: expiryDate },
        manufacturedOn: { before: lot.manufacturedOn, after: manufacturedOn },
      };
      lot.expiryDate = expiryDate;
      lot.manufacturedOn = manufacturedOn;
      await manager.save(StockLot, lot);
      await manager.save(
        manager.create(StockLotEvent, {
          organizationId,
          lotId: lot.id,
          kind: StockLotEventKind.DATES_CORRECTED,
          statusBefore: lot.status,
          statusAfter: lot.status,
          reason: dto.reason.trim(),
          details,
          actorUserId,
        }),
      );
    });
    return this.trace(id, organizationId);
  }

  private async changeStatus(
    id: string,
    organizationId: string,
    actorUserId: string | null,
    reason: string,
    kind: StockLotEventKind,
    from: StockLotStatus[],
    to: StockLotStatus,
  ): Promise<StockLotTrace> {
    await this.dataSource.transaction(async (manager) => {
      const lot = await this.lockLot(manager, id, organizationId);
      if (!from.includes(lot.status)) {
        throw new ConflictError(
          lot.status === StockLotStatus.RECALLED ? 'inventory.lot_recall_is_final' : 'inventory.lot_status_change_not_allowed',
          { lot: lot.code },
        );
      }
      const before = lot.status;
      lot.status = to;
      lot.statusReason = reason.trim();
      if (to === StockLotStatus.RECALLED) {
        lot.recalledAt = new Date();
        lot.recalledByUserId = actorUserId;
      }
      await manager.save(StockLot, lot);
      await manager.save(
        manager.create(StockLotEvent, {
          organizationId,
          lotId: lot.id,
          kind,
          statusBefore: before,
          statusAfter: to,
          reason: reason.trim(),
          details: null,
          actorUserId,
        }),
      );
      this.logger.log(`Lote ${lot.code} (${lot.id}): ${before} → ${to}.`);
    });
    return this.trace(id, organizationId);
  }

  private async lockLot(manager: EntityManager, id: string, organizationId: string): Promise<StockLot> {
    const lot = await manager
      .createQueryBuilder(StockLot, 'lot')
      .where('lot.id = :id', { id })
      .andWhere('lot.organizationId = :organizationId', { organizationId })
      .setLock('pessimistic_write')
      .getOne();
    if (!lot) throw new NotFoundError('inventory.lot_id_not_found', { id });
    return lot;
  }

  private async lotRow(manager: EntityManager, id: string, organizationId: string): Promise<StockLotRow> {
    const today = await organizationToday(manager, organizationId);
    const [row] = await manager.query(
      `SELECT lot."id", lot."product_id" AS "productId", p."sku", p."name" AS "productName",
              p."trackingMethod" AS "trackingMethod", lot."code", lot."expiry_date"::text AS "expiryDate",
              lot."manufactured_on"::text AS "manufacturedOn", lot."status", lot."status_reason" AS "statusReason",
              COALESCE((SELECT SUM(lvl."quantity_on_hand") FROM "stock_lot_levels" lvl WHERE lvl."lot_id" = lot."id"), 0)::text AS "quantityOnHand",
              (lot."expiry_date" - $3::date) AS "daysToExpiry", lot."created_at" AS "createdAt"
         FROM "stock_lots" lot JOIN "products" p ON p."id" = lot."product_id"
        WHERE lot."organization_id" = $1 AND lot."id" = $2`,
      [organizationId, id, today],
    );
    if (!row) throw new NotFoundError('inventory.lot_id_not_found', { id });
    return toRow(row);
  }

  /**
   * Lots joined to this one by a production document: the components issued by the documents that
   * received this lot (`components`), or the finished lots received by the documents this lot was
   * issued to (`derived`).
   */
  private async linkedThroughProduction(
    manager: EntityManager,
    organizationId: string,
    lotId: string,
    direction: 'components' | 'derived',
  ): Promise<LinkedLot[]> {
    const [mine, theirs] = direction === 'components' ? ['PRODUCTION_RECEIPT', 'PRODUCTION_ISSUE'] : ['PRODUCTION_ISSUE', 'PRODUCTION_RECEIPT'];
    const rows: Array<Record<string, unknown>> = await manager.query(
      `SELECT other."lot_id" AS "lotId", lot."code", other."product_id" AS "productId", p."name" AS "productName",
              ABS(SUM(other."quantity"))::text AS "quantity", MIN(other."reference") AS "reference"
         FROM "stock_movements" own
         JOIN "stock_movements" other
           ON other."organization_id" = own."organization_id"
          AND other."source_type" = own."source_type" AND other."source_id" = own."source_id"
          AND other."type" = $4 AND other."lot_id" IS NOT NULL
         JOIN "stock_lots" lot ON lot."id" = other."lot_id"
         JOIN "products" p ON p."id" = other."product_id"
        WHERE own."organization_id" = $1 AND own."lot_id" = $2 AND own."type" = $3 AND own."source_id" IS NOT NULL
        GROUP BY other."lot_id", lot."code", other."product_id", p."name"
        ORDER BY lot."code"`,
      [organizationId, lotId, mine, theirs],
    );
    return rows.map((row) => ({
      lotId: row['lotId'] as string,
      code: row['code'] as string,
      productId: row['productId'] as string,
      productName: row['productName'] as string,
      quantity: Number(row['quantity']),
      reference: row['reference'] as string,
    }));
  }
}

function toRow(row: Record<string, unknown>): StockLotRow {
  const days = row['daysToExpiry'] === null || row['daysToExpiry'] === undefined ? null : Number(row['daysToExpiry']);
  return {
    id: row['id'] as string,
    productId: row['productId'] as string,
    sku: (row['sku'] as string | null) ?? null,
    productName: row['productName'] as string,
    trackingMethod: row['trackingMethod'] as StockLotRow['trackingMethod'],
    code: row['code'] as string,
    expiryDate: (row['expiryDate'] as string | null) ?? null,
    manufacturedOn: (row['manufacturedOn'] as string | null) ?? null,
    status: row['status'] as StockLotStatus,
    statusReason: (row['statusReason'] as string | null) ?? null,
    quantityOnHand: Number(row['quantityOnHand'] ?? 0),
    daysToExpiry: days,
    expired: days !== null && days < 0,
    createdAt: new Date(row['createdAt'] as string).toISOString(),
  };
}

/**
 * Who received (or supplied) the lot, net: a customer who bought 10 and returned 4 has 6. Only the
 * movements whose document a module described count; the quantity function says, per movement, how
 * much it adds to the party's holding.
 */
function summarise(
  movements: ReadonlyArray<StockLotMovementRow>,
  kind: StockPartyKind,
  delta: (movement: StockLotMovementRow) => number,
): StockLotPartySummary[] {
  const byParty = new Map<string, StockLotPartySummary>();
  for (const movement of movements) {
    const change = delta(movement);
    // A sale to nobody in particular (the till's walk-in customer) still counts, unnamed.
    if (!change || (movement.party?.partyKind && movement.party.partyKind !== kind)) continue;
    const party = movement.party;
    const key = party?.partyId ?? `name:${party?.partyName ?? ''}`;
    const known = byParty.get(key) ?? {
      partyKind: kind,
      partyId: party?.partyId ?? null,
      partyName: party?.partyName ?? '',
      partyEmail: party?.partyEmail ?? null,
      partyPhone: party?.partyPhone ?? null,
      quantity: 0,
      documents: [],
    };
    known.quantity = roundQuantity(known.quantity + change);
    const number = party?.number ?? movement.reference;
    if (number && !known.documents.includes(number)) known.documents.push(number);
    byParty.set(key, known);
  }
  return [...byParty.values()].filter((party) => Math.abs(party.quantity) > 1e-9).sort((a, b) => b.quantity - a.quantity);
}
