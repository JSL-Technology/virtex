import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { roundAmount, roundQuantity } from '../../common/money';
import { SaleDocumentColumns, SaleLineColumns, SalesRows, SalesScopeSql, SalesSourceRegistry } from '../../contracts/sales/sales-source.contract';
import { organizationTimeZoneOf } from '../../organizations/contracts/fiscal-today.contract';

/** The sales a figure adds up. */
export interface SalesRange {
  organizationId: string;
  /** First and last day, in the company's calendar. Absent, no limit. */
  from?: string | null;
  to?: string | null;
  /** Absent, the whole company. */
  branches?: readonly string[] | null;
}

/** One product, or one customer, with what was sold and what it cost. */
export interface SoldRow {
  /** The product's or the customer's. For what is neither, what the document says instead. */
  id: string;
  /** SKU, or tax id. */
  code: string | null;
  name: string;
  units: number;
  revenue: number;
  cost: number;
  /** Lines that earned something at no recorded cost: their margin overstates the truth. */
  linesWithoutCost: number;
}

const PARAMETERS = { organizationId: '$1::uuid', from: '$2::date', to: '$3::date', branches: '$4::uuid[]', timeZone: '$5::text' } as const;

const SCOPE: SalesScopeSql = {
  organizationId: PARAMETERS.organizationId,
  branches: PARAMETERS.branches,
  soldOn: (column) =>
    `((${PARAMETERS.from} IS NULL OR ${column} >= ${PARAMETERS.from}) AND (${PARAMETERS.to} IS NULL OR ${column} <= ${PARAMETERS.to}))`,
  // The day's two ends as instants, not the column as a day: the index on the column still serves.
  soldAt: (column) =>
    `((${PARAMETERS.from} IS NULL OR ${column} >= ${PARAMETERS.from}::timestamp AT TIME ZONE ${PARAMETERS.timeZone})
      AND (${PARAMETERS.to} IS NULL OR ${column} < (${PARAMETERS.to} + 1)::timestamp AT TIME ZONE ${PARAMETERS.timeZone}))`,
  dayOf: (column) => `(${column} AT TIME ZONE ${PARAMETERS.timeZone})::date`,
};

const DOCUMENT_COLUMNS: Record<keyof SaleDocumentColumns, string> = { soldOn: 'sold_on', amount: 'amount', isSale: 'is_sale' };
const LINE_COLUMNS: Record<keyof SaleLineColumns, string> = {
  productId: 'product_id',
  productCode: 'product_code',
  productName: 'product_name',
  customerId: 'customer_id',
  customerCode: 'customer_code',
  customerName: 'customer_name',
  quantity: 'quantity',
  revenue: 'revenue',
  cost: 'cost',
};

/** What tells one row of a report from another. */
const KEYS = {
  product: `COALESCE("product_id"::text, "product_name")`,
  customer: `COALESCE("customer_id"::text, "customer_code", "customer_name")`,
} as const;

/**
 * What the company sold, whichever document says it.
 *
 * The home page, the charts, the margin reports and the spreadsheets each added up `invoices` with
 * a rule of their own, and none of them knew the till: a shop opened its home page to «0.00» with
 * its till selling (audit 2026-12-27, FU-32 and FU-33). Every module that sells registers its
 * documents (`SalesSourceRegistry`), and whoever reports on sales asks here, so a figure is the same wherever it is read.
 */
@Injectable()
export class SalesFigures {
  constructor(private readonly sources: SalesSourceRegistry) {}

  /** What was charged, net of what was given back, and in how many sales. */
  async total(manager: EntityManager, range: SalesRange): Promise<{ amount: number; sales: number }> {
    const [row] = await this.read<{ amount: string; sales: string }>(
      manager,
      range,
      `SELECT COALESCE(SUM("amount"), 0) AS "amount", COUNT(*) FILTER (WHERE "is_sale") AS "sales" FROM ${this.documents()} "sold"`,
    );
    return { amount: roundAmount(Number(row.amount)), sales: Number(row.sales) };
  }

  /** The same, by day or by the first day of each month. A period nothing was sold in is absent. */
  async byPeriod(manager: EntityManager, range: SalesRange, unit: 'day' | 'month'): Promise<Map<string, number>> {
    const rows = await this.read<{ period: string; amount: string }>(
      manager,
      range,
      `SELECT to_char(date_trunc('${unit}', "sold_on"), 'YYYY-MM-DD') AS "period", SUM("amount") AS "amount" FROM ${this.documents()} "sold" GROUP BY 1`,
    );
    return new Map(rows.map((row) => [row.period, roundAmount(Number(row.amount))]));
  }

  /** What was earned before tax: what a revenue account, or a budget on one, is compared with. */
  async revenue(manager: EntityManager, range: SalesRange): Promise<number> {
    const [row] = await this.read<{ revenue: string }>(manager, range, `SELECT COALESCE(SUM("revenue"), 0) AS "revenue" FROM ${this.lines()} "sold"`);
    return roundAmount(Number(row.revenue));
  }

  /** What sold most, without what it cost: finding that out is a read of the stock ledger per ticket. */
  async bestSellers(manager: EntityManager, range: SalesRange, limit: number): Promise<Pick<SoldRow, 'name' | 'revenue'>[]> {
    const rows = await this.read<{ name: string; revenue: string }>(
      manager,
      range,
      `SELECT MAX("product_name") AS "name", SUM("revenue") AS "revenue" FROM ${this.lines()} "sold"
        GROUP BY ${KEYS.product} HAVING SUM("revenue") > 0 ORDER BY 2 DESC, 1 LIMIT ${Math.trunc(limit)}`,
    );
    return rows.map((row) => ({ name: row.name, revenue: roundAmount(Number(row.revenue)) }));
  }

  /** By product, the best seller first. A line that names no product goes by what it says. */
  byProduct(manager: EntityManager, range: SalesRange): Promise<SoldRow[]> {
    return this.grouped(manager, range, 'product');
  }

  /** By customer, the biggest first. A sale that identifies nobody is the final consumer's. */
  byCustomer(manager: EntityManager, range: SalesRange): Promise<SoldRow[]> {
    return this.grouped(manager, range, 'customer');
  }

  private async grouped(manager: EntityManager, range: SalesRange, who: keyof typeof KEYS): Promise<SoldRow[]> {
    const rows = await this.read<Record<keyof Omit<SoldRow, 'code'>, string> & Pick<SoldRow, 'code'>>(
      manager,
      range,
      `SELECT ${KEYS[who]} AS "id", MAX("${who}_code") AS "code", MAX("${who}_name") AS "name",
              SUM("quantity") AS "units", SUM("revenue") AS "revenue", COALESCE(SUM("cost"), 0) AS "cost",
              COUNT(*) FILTER (WHERE "cost" IS NULL AND "revenue" <> 0) AS "linesWithoutCost"
         FROM ${this.lines()} "sold"
        GROUP BY 1
        ORDER BY SUM("revenue") DESC, 1`,
    );
    return rows.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      units: roundQuantity(Number(row.units)),
      revenue: roundAmount(Number(row.revenue)),
      cost: roundAmount(Number(row.cost)),
      linesWithoutCost: Number(row.linesWithoutCost),
    }));
  }

  private documents(): string {
    return union(this.sources.all().flatMap((source) => source.documents(SCOPE)), DOCUMENT_COLUMNS);
  }

  private lines(): string {
    return union(this.sources.all().flatMap((source) => source.lines(SCOPE)), LINE_COLUMNS);
  }

  private async read<Row>(manager: EntityManager, range: SalesRange, statement: string): Promise<Row[]> {
    // Named once here: a source need not use every parameter, and PostgreSQL refuses one nobody names.
    const parameters = Object.values(PARAMETERS).map((parameter, index) => `${parameter} AS "p${index}"`);
    return manager.query(`WITH "asked" AS (SELECT ${parameters.join(', ')}) ${statement}`, [
      range.organizationId,
      range.from ?? null,
      range.to ?? null,
      range.branches ?? null,
      await organizationTimeZoneOf(manager, range.organizationId),
    ]);
  }
}

function union<Columns extends object>(rows: SalesRows<Columns>[], names: Record<keyof Columns, string>): string {
  const keys = Object.keys(names) as (keyof Columns)[];
  return `(${rows
    .map(({ columns, from }) => `SELECT ${keys.map((key) => `${String(columns[key])} AS "${names[key]}"`).join(', ')} ${from}`)
    .join('\nUNION ALL\n')})`;
}
