import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { InvoiceStatus } from '../invoices/entities/invoice.entity';
import { roundAmount } from '../common/money';
import { organizationTimeZoneOf, organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { countsAsSaleSql, saleSignSql } from '../shared/database/sales-documents';

/** The branches a figure covers: the ones named, or the whole company when null. */
export type FigureBranches = readonly string[] | null;

/**
 * The headline figures, one method each.
 *
 * They were one statement that answered all four at once, so whoever could read one of them had to
 * be able to read them all. Separate, the home page asks only for what each person may see, and
 * within their branches; the business indicators ask for the four, company-wide.
 */
@Injectable()
export class HeadlineFiguresService {
  constructor(private readonly dataSource: DataSource) {}

  /** What was sold today, net of credit notes, and the change against yesterday. */
  async sales(organizationId: string, branches: FigureBranches = null): Promise<{ today: number; change: number | null }> {
    // «Today» is the company's, not the server's: in Santo Domingo it started at 8 p.m. the day
    // before (audit 2026-11-07, IA-B03).
    const date = await organizationToday(this.dataSource.manager, organizationId);
    const [row]: { today: string; yesterday: string }[] = await this.dataSource.query(
      `SELECT COALESCE(SUM(${saleSignSql('i')} * i."total_in_base_currency") FILTER (WHERE i."issueDate" = $3::date), 0) AS today,
              COALESCE(SUM(${saleSignSql('i')} * i."total_in_base_currency") FILTER (WHERE i."issueDate" = $3::date - 1), 0) AS yesterday
         FROM "invoices" i
        WHERE i."organization_id" = $1
          AND i."issueDate" BETWEEN $3::date - 1 AND $3::date
          AND ${countsAsSaleSql('i')}
          AND ($2::uuid[] IS NULL OR i."branch_id" = ANY($2::uuid[]))`,
      [organizationId, branches, date],
    );
    const today = roundAmount(Number(row?.today ?? 0));
    return { today, change: changeBetween(today, Number(row?.yesterday ?? 0)) };
  }

  /** What customers still owe on issued documents, and on how many. */
  async receivables(organizationId: string, branches: FigureBranches = null): Promise<{ count: number; amount: number }> {
    const [row]: { count: string; amount: string }[] = await this.dataSource.query(
      `SELECT COUNT(*) AS count, COALESCE(SUM(i."balance" * i."exchange_rate"), 0) AS amount
         FROM "invoices" i
        WHERE i."organization_id" = $1
          AND i."status" IN ($3, $4)
          AND ($2::uuid[] IS NULL OR i."branch_id" = ANY($2::uuid[]))`,
      [organizationId, branches, InvoiceStatus.PENDING, InvoiceStatus.PARTIALLY_PAID],
    );
    return { count: Number(row?.count ?? 0), amount: roundAmount(Number(row?.amount ?? 0)) };
  }

  /** How many items are at or under their reorder level, and how many of them have run out. */
  async stock(organizationId: string): Promise<{ low: number; out: number }> {
    const [row]: { low: string; out: string }[] = await this.dataSource.query(
      `SELECT COUNT(*) AS low, COUNT(*) FILTER (WHERE p."stock" <= 0) AS out
         FROM "products" p
        WHERE p."organization_id" = $1 AND ${LOW_STOCK_SQL('p')}`,
      [organizationId],
    );
    return { low: Number(row?.low ?? 0), out: Number(row?.out ?? 0) };
  }

  /** How many customers are active, and the change since the month began. */
  async customers(organizationId: string): Promise<{ active: number; change: number | null }> {
    const zone = await organizationTimeZoneOf(this.dataSource.manager, organizationId);
    const [row]: { active: string; before: string }[] = await this.dataSource.query(
      `SELECT COUNT(*) AS active,
              COUNT(*) FILTER (WHERE c."created_at" < date_trunc('month', now() AT TIME ZONE $2) AT TIME ZONE $2) AS before
         FROM "customers" c
        WHERE c."organization_id" = $1 AND c."status" = 'ACTIVE'`,
      [organizationId, zone],
    );
    const active = Number(row?.active ?? 0);
    return { active, change: changeBetween(active, Number(row?.before ?? 0)) };
  }
}

/**
 * What is running out, against the reorder level the tenant set.
 *
 * An item with no reorder level counts only when it has actually run out: guessing a threshold
 * would fill the list with items nobody is worried about.
 */
export const LOW_STOCK_SQL = (alias: string): string => `(
  ${alias}."kind" = 'GOOD' AND ${alias}."status" = 'Active'
  AND ((${alias}."reorder_level" IS NOT NULL AND ${alias}."stock" <= ${alias}."reorder_level")
       OR (${alias}."reorder_level" IS NULL AND ${alias}."stock" <= 0)))`;

/**
 * The change from `previous` to `current`, as a fraction.
 *
 * Null when there is nothing to compare against: a first day of trading is not "+100 %", and
 * dividing by zero to produce a percentage is how a dashboard starts lying quietly.
 */
export function changeBetween(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return roundAmount((current - previous) / previous);
}
