import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { ProfitabilityReport, ProfitabilityRow } from '@virtex/shared/types';
import { BadRequestError } from '../i18n/localized.exception';
import { daysBetween, toIsoDate } from '../common/dates';
import { roundAmount, sumAmounts, sumQuantities } from '../common/money';
import { branchesInScope, loadBranchScope } from '../organizations/contracts/branch.contract';
import { organizationBaseCurrency } from '../organizations/contracts/base-currency.contract';
import { SalesFigures } from '../sales-figures/contracts/sales-figures';

/** A profitability report may not span more than this. Roughly three fiscal years. */
const MAX_PROFITABILITY_DAYS = 1_150;

/**
 * Gross margin by product and by customer, before tax and in the books' currency.
 *
 * Which documents count, with what sign, and what each line cost is `SalesFigures`'s answer: this
 * report takes the margin. It had a rule of its own, which knew nothing of the till, left the
 * document's discount in the revenue and multiplied the cost of a dollar invoice — already in the
 * books' currency — by the exchange rate (audit 2026-12-27, FU-33).
 */
@Injectable()
export class ProfitabilityService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly sold: SalesFigures,
  ) {}

  byProduct(
    organizationId: string,
    range: { startDate: string; endDate: string; branchId?: string },
    actorUserId?: string,
  ): Promise<ProfitabilityReport> {
    return this.build(organizationId, range, 'product', actorUserId);
  }

  byCustomer(
    organizationId: string,
    range: { startDate: string; endDate: string; branchId?: string },
    actorUserId?: string,
  ): Promise<ProfitabilityReport> {
    return this.build(organizationId, range, 'customer', actorUserId);
  }

  private async build(
    organizationId: string,
    range: { startDate: string; endDate: string; branchId?: string },
    dimension: 'product' | 'customer',
    actorUserId?: string,
  ): Promise<ProfitabilityReport> {
    const startDate = toIsoDate(range.startDate);
    const endDate = toIsoDate(range.endDate);
    if (startDate > endDate) {
      throw new BadRequestError('reports.start_date_cannot_later_than_end');
    }
    if (daysBetween(startDate, endDate) > MAX_PROFITABILITY_DAYS) {
      throw new BadRequestError('reports.requested_range_spans_days_days_maximum', {
        days: daysBetween(startDate, endDate),
        max: MAX_PROFITABILITY_DAYS,
      });
    }

    const scope = await loadBranchScope(this.dataSource.manager, organizationId, actorUserId ?? null);
    const asked = { organizationId, from: startDate, to: endDate, branches: branchesInScope(scope, range.branchId) };
    const [rows, currency] = await Promise.all([
      dimension === 'product' ? this.sold.byProduct(this.dataSource.manager, asked) : this.sold.byCustomer(this.dataSource.manager, asked),
      organizationBaseCurrency(this.dataSource.manager, organizationId),
    ]);

    const mapped: ProfitabilityRow[] = rows
      .map(({ id, code, name, units, revenue, cost }) => {
        const grossProfit = roundAmount(revenue - cost);
        return {
          id,
          code,
          name,
          unitsSold: units,
          totalRevenue: revenue,
          totalCost: cost,
          grossProfit,
          grossMargin: revenue === 0 ? null : roundAmount((grossProfit / revenue) * 100, 2),
        };
      })
      // Most profitable first, which is the order the question is asked in.
      .sort((a, b) => b.grossProfit - a.grossProfit);

    const totalRevenue = sumAmounts(mapped.map((row) => row.totalRevenue));
    const totalCost = sumAmounts(mapped.map((row) => row.totalCost));
    const grossProfit = roundAmount(totalRevenue - totalCost);

    return {
      period: { startDate, endDate },
      currency,
      rows: mapped,
      totals: {
        unitsSold: sumQuantities(mapped.map((row) => row.unitsSold)),
        totalRevenue,
        totalCost,
        grossProfit,
        grossMargin: totalRevenue === 0 ? null : roundAmount((grossProfit / totalRevenue) * 100, 2),
      },
      // Reported rather than hidden. A line sold before the product had a cost produces a 100 %
      // margin, and a reader who is not told will act on it.
      linesWithoutCost: rows.reduce((sum, row) => sum + row.linesWithoutCost, 0),
    };
  }
}
