import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { InvoiceStatus } from '../invoices/entities/invoice.entity';
import { roundAmount } from '../common/money';
import { organizationTimeZoneOf, organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { addDaysIso } from '../common/dates';
import { SalesFigures } from '../sales-figures/contracts/sales-figures';
import { LOW_STOCK_SQL, OUT_OF_STOCK_SQL } from '../shared/database/stock-level';
import { OwedRegistry } from '../contracts/owed/owed.contract';
import type { OwedQuestion, OwedTotal } from '../shared/database/owed-documents';
import { findOrganizationBaseCurrency } from '../organizations/contracts/base-currency.contract';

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
  constructor(
    private readonly dataSource: DataSource,
    private readonly sold: SalesFigures,
    private readonly debts: OwedRegistry,
  ) {}

  /** What was sold today, invoiced or rung at the till, net of what was given back, and the change against yesterday. */
  async sales(organizationId: string, branches: FigureBranches = null): Promise<{ today: number; change: number | null }> {
    // «Today» is the company's, not the server's: in Santo Domingo it started at 8 p.m. the day
    // before (audit 2026-11-07, IA-B03).
    const date = await organizationToday(this.dataSource.manager, organizationId);
    const yesterday = addDaysIso(date, -1);
    const sold = await this.sold.byPeriod(this.dataSource.manager, { organizationId, from: yesterday, to: date, branches }, 'day');
    const today = sold.get(date) ?? 0;
    return { today, change: changeBetween(today, sold.get(yesterday) ?? 0) };
  }

  /** What customers still owe on issued documents, and on how many. */
  async receivables(organizationId: string, branches: FigureBranches = null): Promise<OwedTotal> {
    return this.debts.receivables.total(this.dataSource.manager, await this.owed(organizationId, { branches }));
  }

  /** What of it should already have been paid. */
  async overdue(organizationId: string): Promise<OwedTotal> {
    const overdueOn = await organizationToday(this.dataSource.manager, organizationId);
    return this.debts.receivables.total(this.dataSource.manager, await this.owed(organizationId, { overdueOn }));
  }

  /** What customers owe by how late it is: not due yet, and each rung of the ageing ladder. */
  async receivablesByAge(organizationId: string): Promise<number[]> {
    const today = await organizationToday(this.dataSource.manager, organizationId);
    return this.debts.receivables.byAge(this.dataSource.manager, await this.owed(organizationId), today);
  }

  /** In the books' currency, or in none while the company has not chosen it: its home page opens too. */
  private async owed(organizationId: string, rest: Partial<OwedQuestion> = {}): Promise<OwedQuestion> {
    return { organizationId, currency: await findOrganizationBaseCurrency(this.dataSource.manager, organizationId), ...rest };
  }

  /** How many items are at or under their reorder level, and how many of them have run out. */
  async stock(organizationId: string): Promise<{ low: number; out: number }> {
    const [row]: { low: string; out: string }[] = await this.dataSource.query(
      `SELECT COUNT(*) AS low, COUNT(*) FILTER (WHERE ${OUT_OF_STOCK_SQL('p')}) AS out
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
 * The change from `previous` to `current`, as a fraction.
 *
 * Null when there is nothing to compare against: a first day of trading is not "+100 %", and
 * dividing by zero to produce a percentage is how a dashboard starts lying quietly.
 */
export function changeBetween(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return roundAmount((current - previous) / previous);
}
