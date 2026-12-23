import { LEDGER_STATUSES_SQL } from '../contracts/accounting/ledger-statuses.contract';
import { AccountRole } from '../contracts/accounting/account-role.contract';

import { Injectable, Inject, Logger } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import * as cacheManager_1 from 'cache-manager';
import { ChartOfAccountsService } from '../chart-of-accounts/chart-of-accounts.service';
import { AccountType, AccountCategory } from '../chart-of-accounts/enums/account-enums';
import { Ledger } from '../accounting/entities/ledger.entity';
import { DataSource, Repository } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { Organization } from '../organizations/entities/organization.entity';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import {
  AccountBalancesService,
  toNaturalAmount,
} from '../chart-of-accounts/account-balances.service';
import { roundAmount } from '../common/money';
import { FinancialReportingService } from '../financial-reporting/financial-reporting.service';
import type { CashFlowWaterfall, FinancialKpis } from '@virtex/shared/types';
import { startOfYear, endOfDay } from 'date-fns';
import { BadRequestError, NotFoundError } from '../i18n/localized.exception';

/** Long enough to answer a burst of openings once, short enough that a posting shows on the next one. */
const KPI_TTL_MS = 10_000;

@Injectable()
export class DashboardService {
  private readonly logger = new Logger(DashboardService.name);

  constructor(
    private readonly chartOfAccountsService: ChartOfAccountsService,
    @Inject(CACHE_MANAGER) private cacheManager: cacheManager_1.Cache,
    private readonly dataSource: DataSource,
    @InjectRepository(Organization)
    private readonly organizationRepository: Repository<Organization>,
    private readonly financialReportingService: FinancialReportingService,
    private readonly accountBalances: AccountBalancesService,
  ) {}

  private async getFinancialMetrics(organizationId: string, ledgerId: string) {
    // Signed balances, `debit − credit`, straight from the journal. The previous version summed
    // `account.balances`, a stored per-ledger figure maintained asynchronously, and added revenue
    // to a running total without negating it — so `revenue` came out negative and `netIncome`
    // computed as `revenue − expenses` was `−(revenue + expenses)`. Every KPI built on it (ROE,
    // margins, free cash flow) carried that error.
    const accounts = await this.chartOfAccountsService.findAllForOrg(organizationId);
    // The company's own date, as its documents are dated: late in the evening the server's is tomorrow.
    const today = await organizationToday(this.dataSource.manager, organizationId);
    const balances = await this.accountBalances.balancesAsOf({
      organizationId,
      ledgerId,
      asOf: today,
    });

    // Income-statement figures cover the fiscal year to date, never "since the tenant was created":
    // a margin or a ROE over every year at once describes no period anyone reports on (audit
    // 2026-11-07, IA-B04). Closing entries are left out so a closed year does not net to zero.
    const [fiscalYear] = await this.dataSource.query(
      `SELECT to_char(start_date, 'YYYY-MM-DD') AS start FROM fiscal_years
        WHERE organization_id = $1 AND start_date <= $2 AND end_date >= $2
        ORDER BY start_date DESC LIMIT 1`,
      [organizationId, today],
    );
    const periodFrom: string = fiscalYear?.start ?? `${today.slice(0, 4)}-01-01`;
    const movements = await this.accountBalances.movements({
      organizationId,
      ledgerId,
      from: periodFrom,
      to: today,
      excludeClosingEntries: true,
    });
    const activity = new Map(movements.map((m) => [m.accountId, roundAmount(m.debit - m.credit)]));

    let totalAssets = 0;
    let currentAssets = 0;
    let totalLiabilities = 0;
    let currentLiabilities = 0;
    let totalEquity = 0;
    let revenue = 0;
    let expenses = 0;
    let operatingRevenue = 0;
    let costOfSales = 0;
    let operatingExpenses = 0;
    let depreciation = 0;

    for (const account of accounts) {
      const isResult = account.type === AccountType.REVENUE || account.type === AccountType.EXPENSE;
      const signed = isResult ? activity.get(account.id) ?? 0 : balances.get(account.id) ?? 0;
      if (signed === 0) continue;
      const natural = toNaturalAmount(account.type, signed);

      switch (account.type) {
        case AccountType.ASSET:
          totalAssets += natural;
          if (account.category === AccountCategory.CURRENT_ASSET) currentAssets += natural;
          break;
        case AccountType.LIABILITY:
          totalLiabilities += natural;
          if (account.category === AccountCategory.CURRENT_LIABILITY) {
            currentLiabilities += natural;
          }
          break;
        case AccountType.EQUITY:
          totalEquity += natural;
          break;
        case AccountType.REVENUE:
          revenue += natural;
          if (account.category === AccountCategory.OPERATING_REVENUE) operatingRevenue += natural;
          break;
        case AccountType.EXPENSE:
          expenses += natural;
          if (account.category === AccountCategory.COST_OF_GOODS_SOLD) costOfSales += natural;
          else if (account.category === AccountCategory.OPERATING_EXPENSE) operatingExpenses += natural;
          if (account.systemRole === AccountRole.DEPRECIATION_EXPENSE) depreciation += natural;
          break;
      }
    }

    const netIncome = roundAmount(revenue - expenses);
    const workingCapital = roundAmount(currentAssets - currentLiabilities);
    // Operating EBITDA: operating result before depreciation. Interest and income tax sit in the
    // non-operating categories, so they are outside it by construction; it used to be the NET income
    // itself, published under the EBITDA label (IA-B01).
    const operatingIncome = roundAmount(operatingRevenue - costOfSales - operatingExpenses);
    const ebitda = roundAmount(operatingIncome + depreciation);

    return {
      totalAssets: roundAmount(totalAssets),
      currentAssets: roundAmount(currentAssets),
      totalLiabilities: roundAmount(totalLiabilities),
      currentLiabilities: roundAmount(currentLiabilities),
      totalEquity: roundAmount(totalEquity),
      revenue: roundAmount(revenue),
      netIncome,
      workingCapital,
      operatingIncome,
      depreciation: roundAmount(depreciation),
      ebitda,
      period: { from: periodFrom, to: today },
    };
  }

  /**
   * The financial indicators of the company, from one reading of its ledger.
   *
   * There were nine methods and nine endpoints, and every one of them read the whole chart, its
   * balances and its movements again: opening the indicators cost nine times the same work, and two
   * of them asked a moment apart could disagree. A ratio with nothing to divide by is null, not
   * zero: a company with no short-term debt was told its liquidity was 0.00.
   */
  async getFinancialKpis(organizationId: string): Promise<FinancialKpis> {
    const cacheKey = `financial-kpis:${organizationId}`;
    const cached = await this.cacheManager.get<FinancialKpis>(cacheKey);
    if (cached) return cached;

    const ledger = await this.dataSource.getRepository(Ledger).findOneBy({ organizationId, isDefault: true });
    if (!ledger) throw new BadRequestError('dashboard.no_default_ledger_has_configured_organization');

    const metrics = await this.getFinancialMetrics(organizationId, ledger.id);
    const [freeCashFlow, inventoryValue] = await Promise.all([
      this.freeCashFlow(organizationId, ledger.id, metrics.period),
      this.inventoryValue(organizationId),
    ]);

    const equity = metrics.totalAssets - metrics.totalLiabilities;
    const kpis: FinancialKpis = {
      period: metrics.period,
      ebitda: metrics.ebitda,
      netMargin: ratio(metrics.netIncome, metrics.revenue),
      freeCashFlow,
      returnOnEquity: ratio(metrics.netIncome, equity),
      returnOnAssets: ratio(metrics.netIncome, metrics.totalAssets),
      currentRatio: ratio(metrics.currentAssets, metrics.currentLiabilities),
      quickRatio: ratio(metrics.currentAssets - inventoryValue, metrics.currentLiabilities),
      workingCapital: metrics.workingCapital,
      debtToEquity: ratio(metrics.totalLiabilities, metrics.totalEquity),
    };
    await this.cacheManager.set(cacheKey, kpis, KPI_TTL_MS);
    return kpis;
  }

  /**
   * Free cash flow for the period: the cash that came in and went out through operations and
   * investment, read from the cash and bank accounts themselves (the direct method).
   *
   * It was `net income − working capital`, a level subtracted from a flow. A company created that
   * day with RD$28,800 of opening stock showed −RD$28,800 of free cash flow: the stock is working
   * capital, but no cash ever left for it (QA D02). Now an entry counts only when it moves a cash or
   * bank account, and not when it is financing — its other side is equity (capital, opening
   * balances, dividends) or long-term debt. Opening stock moves no cash; a sale on credit moves none
   * until it is collected; a machine bought in cash is investment and counts.
   *
   * Over the same fiscal year to date as the figures beside it; it used to start in January
   * whatever the company's year was.
   */
  private async freeCashFlow(organizationId: string, ledgerId: string, period: { from: string; to: string }): Promise<number> {
    const [row]: Array<{ fcf: string | null }> = await this.dataSource.query(
      `WITH cash AS (
         SELECT gl_account_id AS id FROM bank_accounts WHERE organization_id = $1
         UNION
         SELECT default_cash_id FROM organization_settings WHERE organization_id = $1 AND default_cash_id IS NOT NULL
         UNION
         SELECT default_bank_id FROM organization_settings WHERE organization_id = $1 AND default_bank_id IS NOT NULL
       ),
       entries AS (
         SELECT je.id,
                SUM(CASE WHEN l.account_id IN (SELECT id FROM cash) THEN v.debit - v.credit ELSE 0 END) AS cash_delta,
                BOOL_OR(a.type = 'EQUITY' OR a.category = 'NON_CURRENT_LIABILITY') AS financing
           FROM journal_entries je
           JOIN journal_entry_lines l ON l.journal_entry_id = je.id
           JOIN journal_entry_line_valuations v ON v.journal_entry_line_id = l.id AND v.ledger_id = $2
           JOIN accounts a ON a.id = l.account_id
          WHERE je.organization_id = $1
            AND je.status IN ${LEDGER_STATUSES_SQL}
            AND je.date BETWEEN $3 AND $4
          GROUP BY je.id
       )
       SELECT SUM(cash_delta) FILTER (WHERE NOT financing) AS fcf FROM entries`,
      [organizationId, ledgerId, period.from, period.to],
    );
    return roundAmount(Number(row?.fcf ?? 0));
  }

  /** What the stock on hand is worth at cost. Added up by the database, not by reading the catalogue. */
  private async inventoryValue(organizationId: string): Promise<number> {
    const [row]: Array<{ value: string }> = await this.dataSource.query(
      `SELECT COALESCE(SUM(p."cost" * p."stock"), 0) AS value FROM "products" p WHERE p."organization_id" = $1`,
      [organizationId],
    );
    return roundAmount(Number(row?.value ?? 0));
  }

  async getConsolidatedCashFlowWaterfall(parentOrganizationId: string): Promise<CashFlowWaterfall> {
    const parentOrg = await this.organizationRepository.findOne({
        where: { id: parentOrganizationId },
        relations: ['subsidiaries', 'subsidiaries.subsidiary'],
    });

    if (!parentOrg) {
        throw new NotFoundError('dashboard.parent_organization_not_found');
    }

    const organizationIds = [parentOrganizationId, ...parentOrg.subsidiaries.map(s => s.subsidiary.id)];
    const today = new Date();
    const startDate = startOfYear(today);
    const endDate = endOfDay(today);

    const consolidated = {
      openingBalance: 0,
      operating: 0,
      investing: 0,
      financing: 0,
      endingBalance: 0,
    };

    for (const orgId of organizationIds) {
      const defaultLedger = await this.dataSource
        .getRepository(Ledger)
        .findOneBy({ organizationId: orgId, isDefault: true });
      if (!defaultLedger) {
        this.logger.warn(
          `Se omite la organización ${orgId} de la consolidación: no tiene libro contable por defecto.`,
        );
        continue;
      }

      // The statement itself, not a re-derivation of it. Every subsidiary's own cash flow ties, so
      // the sum of them ties too.
      const statement = await this.financialReportingService.getCashFlowStatement(
        orgId,
        startDate,
        endDate,
        defaultLedger.id,
      );

      consolidated.openingBalance += statement.openingCash;
      consolidated.operating += statement.operating.total;
      consolidated.investing += statement.investing.total;
      consolidated.financing += statement.financing.total;
      consolidated.endingBalance += statement.closingCash;
    }

    return {
      openingBalance: roundAmount(consolidated.openingBalance),
      operating: roundAmount(consolidated.operating),
      investing: roundAmount(consolidated.investing),
      financing: roundAmount(consolidated.financing),
      endingBalance: roundAmount(consolidated.endingBalance),
    };
  }
}

/** A fraction to four decimals, or null when there is nothing (or less than nothing) to divide by. */
function ratio(numerator: number, denominator: number): number | null {
  return denominator > 0 ? roundAmount(numerator / denominator, 4) : null;
}
