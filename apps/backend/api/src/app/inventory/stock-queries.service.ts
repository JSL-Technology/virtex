import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { StockReservationStatusValue, StockMovementType } from '@virtex/shared/types';
import { StockMovementsQueryDto, StockOnHandQueryDto, StockReservationsQueryDto } from './dto/stock-query.dto';
import { likeTerm } from '../common/database/search-term';
import { roundAmount } from '../common/money';
import { LOW_STOCK_SQL, OUT_OF_STOCK_SQL } from '../shared/database/stock-level';

export interface StockOnHandRow {
  productId: string;
  sku: string | null;
  name: string;
  /** Null for a product that runs short and was never received anywhere. */
  warehouseId: string | null;
  warehouseName: string | null;
  quantityOnHand: number;
  /** Set aside for documents that will take it later (INV-07). */
  quantityReserved: number;
  /** What can still be promised or sold: on hand less reserved; negative is a shortfall. */
  quantityAvailable: number;
  reorderLevel: number | null;
  unitCost: number;
  value: number;
}

export interface StockReservationRow {
  id: string;
  productId: string;
  sku: string | null;
  productName: string;
  warehouseId: string;
  warehouseName: string;
  /** The document that holds it: `quote`, `invoice`. */
  sourceType: string;
  sourceId: string;
  reference: string;
  quantity: number;
  quantityOpen: number;
  quantityConsumed: number;
  quantityReleased: number;
  /** Passed on to the document this one became. */
  quantityTransferred: number;
  status: StockReservationStatusValue;
  closeReason: string | null;
  createdAt: string;
  closedAt: string | null;
}

export interface StockMovementRow {
  id: string;
  date: string;
  productId: string;
  sku: string | null;
  productName: string;
  warehouseId: string;
  warehouseName: string;
  type: StockMovementType;
  reference: string;
  sourceType: string | null;
  sourceId: string | null;
  quantity: number;
  unitCost: number;
  value: number;
  /** What was held after this movement — in the warehouse when one is filtered, else company-wide. */
  balance: number;
  /** The lot or serial the line moved (V4); null for a product without lots. */
  lotId: string | null;
  lotCode: string | null;
  lotExpiryDate: string | null;
}

const page = (query: { page?: number; limit?: number }) => {
  const limit = Math.min(Math.max(query.limit ?? 100, 1), 500);
  const current = Math.max(query.page ?? 1, 1);
  return { limit, offset: (current - 1) * limit, page: current };
};

/**
 * What is held and how it got there: the two questions every inventory screen starts from.
 *
 * Read with SQL rather than entities because both are aggregates over the ledger: the stock
 * register joins balances to the catalogue and values them, and the kardex needs a running balance,
 * which is a window function — computed over the whole history and only then cut to the dates
 * asked for, so the first row of March starts from what was held at the end of February.
 */
@Injectable()
export class StockQueriesService {
  constructor(private readonly dataSource: DataSource) {}

  async onHand(organizationId: string, query: StockOnHandQueryDto) {
    const { limit, offset, page: current } = page(query);
    const params: unknown[] = [organizationId];
    const where = [`p."organization_id" = $1`];
    if (query.warehouseId) {
      params.push(query.warehouseId);
      where.push(`l."warehouse_id" = $${params.length}`);
    }
    if (query.productId) {
      params.push(query.productId);
      where.push(`l."product_id" = $${params.length}`);
    }
    const term = likeTerm(query.search);
    if (term) {
      params.push(term);
      where.push(`(p."name" ILIKE $${params.length} OR p."sku" ILIKE $${params.length})`);
    }
    // A row with nothing held but goods promised is a shortfall, and is shown.
    if (query.level) where.push(query.level === 'out' ? OUT_OF_STOCK_SQL('p') : LOW_STOCK_SQL('p'));
    else if (!query.includeZero) where.push(`(l."quantity_on_hand" <> 0 OR l."quantity_reserved" <> 0)`);

    // What runs short is a product, wherever it was held: one never received has no level to join.
    const join = query.level ? 'LEFT JOIN' : 'JOIN';
    const from = `
      FROM "products" p
      ${join} "stock_levels" l ON l."product_id" = p."id" AND l."organization_id" = p."organization_id"
      ${join} "warehouses" w ON w."id" = l."warehouse_id"
     WHERE ${where.join(' AND ')}`;

    const [rows, [totals]] = await Promise.all([
      this.dataSource.query(
        `SELECT p."id" AS "productId", p."sku", p."name", l."warehouse_id" AS "warehouseId",
                w."name" AS "warehouseName", l."quantity_on_hand" AS "quantityOnHand",
                l."quantity_reserved" AS "quantityReserved",
                p."reorder_level" AS "reorderLevel", p."cost" AS "unitCost"
         ${from}
         ORDER BY p."name" ASC, w."name" ASC
         LIMIT ${limit} OFFSET ${offset}`,
        params,
      ),
      this.dataSource.query(
        `SELECT COUNT(*)::int AS "count", COUNT(DISTINCT p."id")::int AS "products", COALESCE(SUM(l."quantity_on_hand" * p."cost"), 0) AS "value" ${from}`,
        params,
      ),
    ]);

    const items: StockOnHandRow[] = rows.map((row: Record<string, unknown>) => {
      const quantity = Number(row['quantityOnHand'] ?? 0);
      const unitCost = Number(row['unitCost']);
      return {
        productId: row['productId'] as string,
        sku: (row['sku'] as string | null) ?? null,
        name: row['name'] as string,
        warehouseId: (row['warehouseId'] as string | null) ?? null,
        warehouseName: (row['warehouseName'] as string | null) ?? null,
        quantityOnHand: quantity,
        quantityReserved: Number(row['quantityReserved'] ?? 0),
        // Never below zero: a count or an annulment that leaves fewer than reserved means nothing
        // can be sold, not a negative quantity to sell — as the till reads it.
        quantityAvailable: Math.max(0, roundAmount(quantity - Number(row['quantityReserved'] ?? 0), 6)),
        reorderLevel: row['reorderLevel'] === null ? null : Number(row['reorderLevel']),
        unitCost,
        // The value the posting booked, when it stated one; otherwise the row's own product.
        value: row['value'] === null || row['value'] === undefined ? roundAmount(quantity * unitCost) : Number(row['value']),
      };
    });
    const total = Number(totals?.count ?? 0);
    return {
      items,
      total,
      page: current,
      limit,
      pages: Math.max(1, Math.ceil(total / limit)),
      /** How many different products those rows are about. */
      products: Number(totals?.products ?? 0),
      totalValue: roundAmount(Number(totals?.value ?? 0)),
    };
  }

  /**
   * Goods set aside and for which document (INV-07): open by default, newest first, with the
   * product, the warehouse and the document's number.
   */
  async reservations(organizationId: string, query: StockReservationsQueryDto) {
    const { limit, offset, page: current } = page(query);
    const params: unknown[] = [organizationId];
    const where = [`r."organization_id" = $1`];
    const add = (column: string, value: unknown) => {
      params.push(value);
      where.push(`r."${column}" = $${params.length}`);
    };
    if (query.status !== 'ALL') add('status', query.status ?? 'OPEN');
    if (query.productId) add('product_id', query.productId);
    if (query.warehouseId) add('warehouse_id', query.warehouseId);
    if (query.sourceType) add('source_type', query.sourceType);
    if (query.sourceId) add('source_id', query.sourceId);

    const from = `
      FROM "stock_reservations" r
      JOIN "products" p ON p."id" = r."product_id"
      JOIN "warehouses" w ON w."id" = r."warehouse_id"
     WHERE ${where.join(' AND ')}`;
    const [rows, [totals]] = await Promise.all([
      this.dataSource.query(
        `SELECT r."id", r."product_id" AS "productId", p."sku", p."name" AS "productName",
                r."warehouse_id" AS "warehouseId", w."name" AS "warehouseName",
                r."source_type" AS "sourceType", r."source_id" AS "sourceId", r."reference",
                r."quantity", r."quantity_open" AS "quantityOpen", r."quantity_consumed" AS "quantityConsumed",
                r."quantity_released" AS "quantityReleased", r."quantity_transferred" AS "quantityTransferred", r."status", r."close_reason" AS "closeReason",
                r."created_at" AS "createdAt", r."closed_at" AS "closedAt"
         ${from}
         ORDER BY r."created_at" DESC, r."id" DESC
         LIMIT ${limit} OFFSET ${offset}`,
        params,
      ),
      this.dataSource.query(`SELECT COUNT(*)::int AS "count" ${from}`, params),
    ]);
    const items: StockReservationRow[] = rows.map((row: Record<string, unknown>) => ({
      id: row['id'] as string,
      productId: row['productId'] as string,
      sku: (row['sku'] as string | null) ?? null,
      productName: row['productName'] as string,
      warehouseId: row['warehouseId'] as string,
      warehouseName: row['warehouseName'] as string,
      sourceType: row['sourceType'] as string,
      sourceId: row['sourceId'] as string,
      reference: row['reference'] as string,
      quantity: Number(row['quantity']),
      quantityOpen: Number(row['quantityOpen']),
      quantityConsumed: Number(row['quantityConsumed']),
      quantityReleased: Number(row['quantityReleased']),
      quantityTransferred: Number(row['quantityTransferred']),
      status: row['status'] as StockReservationRow['status'],
      closeReason: (row['closeReason'] as string | null) ?? null,
      createdAt: new Date(row['createdAt'] as string).toISOString(),
      closedAt: row['closedAt'] ? new Date(row['closedAt'] as string).toISOString() : null,
    }));
    const total = Number(totals?.count ?? 0);
    return { items, total, page: current, limit, pages: Math.max(1, Math.ceil(total / limit)) };
  }

  async movements(organizationId: string, query: StockMovementsQueryDto) {
    const { limit, offset, page: current } = page(query);
    const params: unknown[] = [organizationId];
    const scope = [`m."organization_id" = $1`];
    if (query.productId) {
      params.push(query.productId);
      scope.push(`m."product_id" = $${params.length}`);
    }
    if (query.warehouseId) {
      params.push(query.warehouseId);
      scope.push(`m."warehouse_id" = $${params.length}`);
    }
    // One lot's kardex (V4): its balance runs on its own lines.
    if (query.lotId) {
      params.push(query.lotId);
      scope.push(`m."lot_id" = $${params.length}`);
    }
    // The balance runs per warehouse when one is asked for, else per product across the company.
    const partition = query.warehouseId ? `m."product_id", m."warehouse_id"` : `m."product_id"`;

    const cut: string[] = [];
    if (query.from) {
      params.push(query.from);
      cut.push(`"date" >= $${params.length}::date`);
    }
    if (query.to) {
      params.push(query.to);
      cut.push(`"date" < ($${params.length}::date + 1)`);
    }
    if (query.type) {
      params.push(query.type);
      cut.push(`"type" = $${params.length}`);
    }

    const ledger = `
      WITH ledger AS (
        SELECT m."id", m."date", m."product_id", m."warehouse_id", m."type", m."reference",
               m."source_type", m."source_id", m."quantity", m."cost", m."value", m."lot_id",
               SUM(m."quantity") OVER (PARTITION BY ${partition} ORDER BY m."date", m."id"
                                       ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS "balance"
          FROM "stock_movements" m
         WHERE ${scope.join(' AND ')}
      )`;
    const filtered = `FROM ledger ${cut.length ? `WHERE ${cut.join(' AND ')}` : ''}`;

    const [rows, [count]] = await Promise.all([
      this.dataSource.query(
        `${ledger}
         SELECT l."id", l."date", l."product_id" AS "productId", p."sku", p."name" AS "productName",
                l."warehouse_id" AS "warehouseId", w."name" AS "warehouseName", l."type", l."reference",
                l."source_type" AS "sourceType", l."source_id" AS "sourceId", l."quantity", l."cost", l."value", l."balance",
                l."lot_id" AS "lotId", lot."code" AS "lotCode", lot."expiry_date"::text AS "lotExpiryDate"
           FROM (SELECT * ${filtered}) l
           JOIN "products" p ON p."id" = l."product_id"
           JOIN "warehouses" w ON w."id" = l."warehouse_id"
           LEFT JOIN "stock_lots" lot ON lot."id" = l."lot_id"
          ORDER BY ${movementOrder(query)}
          LIMIT ${limit} OFFSET ${offset}`,
        params,
      ),
      this.dataSource.query(`${ledger} SELECT COUNT(*)::int AS "count" ${filtered}`, params),
    ]);

    // What was held before the first row asked for: the kardex opens with it.
    let openingBalance: number | null = null;
    if (query.productId && query.from) {
      const openingParams: unknown[] = [organizationId, query.productId, query.from];
      let narrowing = '';
      if (query.warehouseId) {
        openingParams.push(query.warehouseId);
        narrowing += ` AND "warehouse_id" = $${openingParams.length}`;
      }
      // One lot's kardex opens with what that lot held, not the product.
      if (query.lotId) {
        openingParams.push(query.lotId);
        narrowing += ` AND "lot_id" = $${openingParams.length}`;
      }
      const [opening] = await this.dataSource.query(
        `SELECT COALESCE(SUM("quantity"), 0) AS "balance" FROM "stock_movements"
          WHERE "organization_id" = $1 AND "product_id" = $2 AND "date" < $3::date${narrowing}`,
        openingParams,
      );
      openingBalance = Number(opening?.balance ?? 0);
    }

    const items: StockMovementRow[] = rows.map((row: Record<string, unknown>) => {
      const quantity = Number(row['quantity']);
      const unitCost = Number(row['cost']);
      return {
        id: row['id'] as string,
        date: new Date(row['date'] as string).toISOString(),
        productId: row['productId'] as string,
        sku: (row['sku'] as string | null) ?? null,
        productName: row['productName'] as string,
        warehouseId: row['warehouseId'] as string,
        warehouseName: row['warehouseName'] as string,
        type: row['type'] as string,
        reference: row['reference'] as string,
        sourceType: (row['sourceType'] as string | null) ?? null,
        sourceId: (row['sourceId'] as string | null) ?? null,
        quantity,
        unitCost,
        // The value the posting booked, when it stated one; otherwise the row's own product.
        value: row['value'] === null || row['value'] === undefined ? roundAmount(quantity * unitCost) : Number(row['value']),
        balance: Number(row['balance']),
        lotId: (row['lotId'] as string | null) ?? null,
        lotCode: (row['lotCode'] as string | null) ?? null,
        lotExpiryDate: (row['lotExpiryDate'] as string | null) ?? null,
      };
    });
    const total = Number(count?.count ?? 0);
    return { items, total, page: current, limit, pages: Math.max(1, Math.ceil(total / limit)), openingBalance };
  }
}

/** Whitelisted: the column comes from the query string and goes into SQL. */
const MOVEMENT_ORDER_COLUMNS: Record<NonNullable<StockMovementsQueryDto['sort']>, string> = {
  date: 'l."date"',
  product: 'p."name"',
  warehouse: 'w."name"',
  type: 'l."type"',
  reference: 'l."reference"',
  quantity: 'l."quantity"',
  cost: 'l."cost"',
};

/** The requested order, then chronological, so equal values keep the kardex's own order. */
function movementOrder(query: StockMovementsQueryDto): string {
  const column = query.sort ? MOVEMENT_ORDER_COLUMNS[query.sort] : undefined;
  const chronological = 'l."date" ASC, l."id" ASC';
  if (!column) return chronological;
  const direction = query.direction === 'desc' ? 'DESC' : 'ASC';
  return `${column} ${direction} NULLS LAST, ${chronological}`;
}
