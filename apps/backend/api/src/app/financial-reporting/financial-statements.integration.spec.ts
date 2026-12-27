import { EventEmitter2 } from '@nestjs/event-emitter';
import { setCompanySettings } from '../common/database/testing/company-settings';
import { Ledger } from '../accounting/entities/ledger.entity';
import { AccountingPeriod, PeriodStatus } from '../accounting/entities/accounting-period.entity';
import { ResultTransferService } from '../accounting/result-transfer.service';
import { AccountBalancesService } from '../chart-of-accounts/account-balances.service';
import { Account } from '../chart-of-accounts/entities/account.entity';
import { AccountCategory, AccountNature, AccountRole, AccountType } from '../chart-of-accounts/enums/account-enums';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';
import { testExchangeRateResolver } from '../currencies/exchange-rate-resolver.testing';
import { CreateJournalEntryDto } from '../journal-entries/dto/create-journal-entry.dto';
import { Journal } from '../journal-entries/entities/journal.entity';
import { DimensionValue } from '../dimensions/entities/dimension-value.entity';
import { Dimension } from '../dimensions/entities/dimension.entity';
import { JournalEntry, JournalEntryStatus } from '../journal-entries/entities/journal-entry.entity';
import { JournalEntryAttachment } from '../journal-entries/entities/journal-entry-attachment.entity';
import { JournalEntriesService } from '../journal-entries/journal-entries.service';
import { JournalEntryNumberingService } from '../journal-entries/journal-entry-numbering.service';
import { numberSeriesFor } from '../shared/number-series/number-series.testing';
import {
  FinancialReportingService,
  expenseAccounts,
  revenueAccounts,
  type ReportAccountLine,
} from './financial-reporting.service';
import { ChangeAuditAdapter } from '../audit/access-audit.adapter';
import { AuditTrailService } from '../audit/audit.service';
import { AuditLog } from '../audit/entities/audit-log.entity';

/**
 * The balance sheet and the income statement against a set of books worked out by hand (R-12).
 *
 * Two years of a small trading company. Every figure asserted below is written as a number that
 * was added up on paper from the entries of `seedBooks`, never as an expression of what the
 * service returned: a test that recomputes the total with the same formula agrees with the same
 * mistake.
 *
 *   2025, closed                                2026, first quarter, open
 *   ─────────────────────────────────────       ──────────────────────────────────────────
 *   Sales                      200,000.00       Sales                       500,000.00
 *   Cost of sales               80,000.00       Returns (contra-revenue)     25,000.50
 *   Salaries                    30,000.00       Net revenue                 474,999.50
 *   Depreciation                48,000.00       Cost of sales               210,000.00
 *   Before tax                  42,000.00       Gross profit                264,999.50
 *   Income tax (27 %)           11,340.00       Salaries                     90,000.25
 *   Net                         30,660.00       Rent                         45,000.00
 *                                               Depreciation                 12,000.00
 *                                               Operating                   117,999.25
 *                                               Other income                 12,000.10
 *                                               Finance costs                 7,251.05
 *                                               Before tax                  122,748.30
 *                                               Income tax (27 %)            33,142.04
 *                                               Net                          89,606.26
 *
 * And around them, everything a statement must leave out: an entry waiting for approval, a draft,
 * a reversed entry, one posted the day after the cut-off, one of another ledger and another
 * company with the same chart.
 */
describeWithDb('the balance sheet and the income statement, against books added up by hand', () => {
  jest.setTimeout(180_000);

  let db: AppRoleHarness;
  let entries: JournalEntriesService;
  let reporting: FinancialReportingService;
  let company: Books;
  let neighbour: Books;

  const workflows = { startApprovalProcess: jest.fn().mockResolvedValue(null), announcePending: jest.fn() };
  const ACTOR = '66666666-6666-4666-8666-666666666666';

  interface Books {
    organizationId: string;
    ledgerId: string;
    secondLedgerId: string;
    journalId: string;
    account: Record<string, string>;
  }
  type Line = [account: string, debit: number, credit: number, dimensions?: Record<string, string>];

  const CHART: ReadonlyArray<[key: string, code: string, type: AccountType, category: AccountCategory, nature: AccountNature, role?: AccountRole]> = [
    ['bank', '1120', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT, AccountRole.BANK],
    ['receivable', '1130', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT, AccountRole.ACCOUNTS_RECEIVABLE],
    ['inventory', '1140', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT, AccountRole.INVENTORY],
    ['taxReceivable', '1150', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT, AccountRole.TAX_RECEIVABLE],
    ['equipment', '1210', AccountType.ASSET, AccountCategory.NON_CURRENT_ASSET, AccountNature.DEBIT],
    ['accumulated', '1220', AccountType.ASSET, AccountCategory.NON_CURRENT_ASSET, AccountNature.CREDIT, AccountRole.ACCUMULATED_DEPRECIATION],
    ['payable', '2110', AccountType.LIABILITY, AccountCategory.CURRENT_LIABILITY, AccountNature.CREDIT, AccountRole.ACCOUNTS_PAYABLE],
    ['taxPayable', '2130', AccountType.LIABILITY, AccountCategory.CURRENT_LIABILITY, AccountNature.CREDIT, AccountRole.TAX_PAYABLE],
    ['incomeTaxPayable', '2150', AccountType.LIABILITY, AccountCategory.CURRENT_LIABILITY, AccountNature.CREDIT],
    ['loan', '2210', AccountType.LIABILITY, AccountCategory.NON_CURRENT_LIABILITY, AccountNature.CREDIT],
    ['capital', '3100', AccountType.EQUITY, AccountCategory.OWNERS_EQUITY, AccountNature.CREDIT],
    ['retained', '3300', AccountType.EQUITY, AccountCategory.RETAINED_EARNINGS, AccountNature.CREDIT, AccountRole.RETAINED_EARNINGS],
    ['sales', '4100', AccountType.REVENUE, AccountCategory.OPERATING_REVENUE, AccountNature.CREDIT, AccountRole.SALES_REVENUE],
    ['returns', '4300', AccountType.REVENUE, AccountCategory.OPERATING_REVENUE, AccountNature.DEBIT, AccountRole.SALES_DISCOUNTS],
    ['otherIncome', '4900', AccountType.REVENUE, AccountCategory.NON_OPERATING_REVENUE, AccountNature.CREDIT],
    ['cost', '5100', AccountType.EXPENSE, AccountCategory.COST_OF_GOODS_SOLD, AccountNature.DEBIT, AccountRole.COST_OF_GOODS_SOLD],
    ['salaries', '5200', AccountType.EXPENSE, AccountCategory.OPERATING_EXPENSE, AccountNature.DEBIT],
    ['rent', '5300', AccountType.EXPENSE, AccountCategory.OPERATING_EXPENSE, AccountNature.DEBIT],
    ['depreciation', '5500', AccountType.EXPENSE, AccountCategory.OPERATING_EXPENSE, AccountNature.DEBIT, AccountRole.DEPRECIATION_EXPENSE],
    ['finance', '5700', AccountType.EXPENSE, AccountCategory.NON_OPERATING_EXPENSE, AccountNature.DEBIT],
    ['incomeTax', '5950', AccountType.EXPENSE, AccountCategory.INCOME_TAX_EXPENSE, AccountNature.DEBIT],
  ];

  const openBooks = async (label: string): Promise<Books> => {
    const organizationId = await createTestOrganization(db.admin, label);
    const ledgers = db.admin.getRepository(Ledger);
    const main = await ledgers.save(ledgers.create({ organizationId, name: 'Principal', currency: 'DOP', isDefault: true, isActive: true }));
    const second = await ledgers.save(ledgers.create({ organizationId, name: 'Fiscal', currency: 'DOP', isDefault: false, isActive: true }));
    const [general] = await db.admin.getRepository(Journal).save([
      { organizationId, code: 'GENERAL', name: 'Diario general', type: 'GENERAL' as const },
      { organizationId, code: 'CIERRE', name: 'Diario de cierre', type: 'GENERAL' as const },
    ]);

    const accounts = db.admin.getRepository(Account);
    const account: Record<string, string> = {};
    for (const [key, code, type, category, nature, systemRole] of CHART) {
      const saved = await accounts.save(
        accounts.create({ effectiveFrom: '2000-01-01', organizationId, code, name: { es: key }, type, category, nature, systemRole: systemRole ?? null, isPostable: true, isActive: true }),
      );
      account[key] = saved.id;
    }

    // Each setting where it lives (ARQ-03), read and then saved: the database creates the domains'
    // rows with the general one while the previous version still writes there (1790140600000).
    await setCompanySettings(db.admin, organizationId, { baseCurrency: 'DOP', defaultRetainedEarningsAccountId: account['retained'] });
    await db.admin.getRepository(AccountingPeriod).save([
      { organizationId, name: '2025', startDate: '2025-01-01' as unknown as Date, endDate: '2025-12-31' as unknown as Date, status: PeriodStatus.OPEN },
      { organizationId, name: '2026', startDate: '2026-01-01' as unknown as Date, endDate: '2026-12-31' as unknown as Date, status: PeriodStatus.OPEN },
    ]);
    const centre = await db.admin.getRepository(Dimension).save({ organizationId, name: 'centro', isActive: true });
    await db.admin.getRepository(DimensionValue).save(['norte', 'sur'].map((value) => ({ value, dimensionId: centre.id, isActive: true })));
    return { organizationId, ledgerId: main.id, secondLedgerId: second.id, journalId: general.id, account };
  };

  /** Posted as the product posts it: by the application, in the company's own unit of work. */
  const postTo = (books: Books, date: string, description: string, lines: Line[], ledgerId?: string): Promise<JournalEntry> =>
    db.asTenant(books.organizationId, () =>
      entries.create(
      {
        date,
        description,
        journalId: books.journalId,
        ...(ledgerId ? { ledgerId } : {}),
        lines: lines.map(([key, debit, credit, dimensions]) => ({ accountId: books.account[key], debit, credit, ...(dimensions ? { dimensions } : {}) })),
      } as CreateJournalEntryDto,
      books.organizationId,
      { actorUserId: ACTOR },
      ),
    );

  const NORTH = { centro: 'norte' };
  const SOUTH = { centro: 'sur' };

  const seedBooks = async (books: Books): Promise<void> => {
    const post = (date: string, description: string, lines: Line[]) => postTo(books, date, description, lines);

    await post('2025-01-02', 'Aporte de capital', [['bank', 1_000_000, 0], ['capital', 0, 1_000_000]]);
    await post('2025-01-15', 'Equipo', [['equipment', 240_000, 0], ['bank', 0, 240_000]]);
    await post('2025-02-01', 'Préstamo a largo plazo', [['bank', 300_000, 0], ['loan', 0, 300_000]]);
    await post('2025-03-01', 'Compra de mercancía', [['inventory', 150_000, 0], ['taxReceivable', 27_000, 0], ['payable', 0, 177_000]]);
    await post('2025-06-10', 'Venta de contado', [['bank', 236_000, 0], ['sales', 0, 200_000], ['taxPayable', 0, 36_000]]);
    await post('2025-06-10', 'Costo de la venta', [['cost', 80_000, 0], ['inventory', 0, 80_000]]);
    await post('2025-12-31', 'Depreciación', [['depreciation', 48_000, 0], ['accumulated', 0, 48_000]]);
    await post('2025-12-31', 'Sueldos', [['salaries', 30_000, 0], ['bank', 0, 30_000]]);
    await post('2025-12-31', 'Impuesto del ejercicio', [['incomeTax', 11_340, 0], ['incomeTaxPayable', 0, 11_340]]);

    await post('2026-01-05', 'Compra de mercancía', [['inventory', 260_000, 0], ['taxReceivable', 46_800, 0], ['payable', 0, 306_800]]);
    await post('2026-01-20', 'Venta a crédito', [
      ['receivable', 590_000, 0],
      ['sales', 0, 300_000, NORTH],
      ['sales', 0, 200_000, SOUTH],
      ['taxPayable', 0, 90_000],
    ]);
    await post('2026-01-20', 'Costo de la venta', [['cost', 210_000, 0], ['inventory', 0, 210_000]]);
    await post('2026-02-03', 'Devolución', [['returns', 25_000.5, 0], ['taxPayable', 4_500.09, 0], ['receivable', 0, 29_500.59]]);
    await post('2026-02-28', 'Cobro', [['bank', 400_000, 0], ['receivable', 0, 400_000]]);
    await post('2026-02-28', 'Sueldos', [
      ['salaries', 60_000.1, 0, NORTH],
      ['salaries', 30_000.15, 0, SOUTH],
      ['bank', 0, 90_000.25],
    ]);
    await post('2026-03-10', 'Alquiler', [['rent', 45_000, 0], ['bank', 0, 45_000]]);
    await post('2026-03-31', 'Intereses', [['finance', 7_250.75, 0], ['bank', 0, 7_250.75]]);
    // 0.10 + 0.20: the sum a statement added in floating point prints as 0.30000000000000004.
    await post('2026-03-31', 'Comisión bancaria', [['finance', 0.1, 0], ['bank', 0, 0.1]]);
    await post('2026-03-31', 'Comisión bancaria', [['finance', 0.2, 0], ['bank', 0, 0.2]]);
    await post('2026-03-31', 'Otros ingresos', [['bank', 12_000.1, 0], ['otherIncome', 0, 12_000.1]]);
    await post('2026-03-31', 'Depreciación', [['depreciation', 12_000, 0], ['accumulated', 0, 12_000]]);
    await post('2026-03-31', 'Impuesto del trimestre', [['incomeTax', 33_142.04, 0], ['incomeTaxPayable', 0, 33_142.04]]);
  };

  /** Everything the statements of the first quarter must not count. */
  const seedNoise = async (books: Books): Promise<void> => {
    const wrong = await postTo(books, '2026-03-15', 'Alquiler duplicado', [['rent', 5_000, 0], ['bank', 0, 5_000]]);
    await db.asTenant(books.organizationId, () =>
      entries.reverse(wrong.id, books.organizationId, { reversalDate: '2026-03-16', reason: 'Duplicado' }, { actorUserId: ACTOR }),
    );

    await postTo(books, '2026-04-01', 'Venta posterior al corte', [['bank', 1_000, 0], ['sales', 0, 1_000]]);
    await postTo(books, '2026-03-31', 'Depreciación fiscal acelerada', [['depreciation', 3_000, 0], ['accumulated', 0, 3_000]], books.secondLedgerId);

    workflows.startApprovalProcess.mockResolvedValueOnce({ id: '77777777-7777-4777-8777-777777777777' });
    const pending = await postTo(books, '2026-03-20', 'Pendiente de aprobación', [['bank', 888_888, 0], ['sales', 0, 888_888]]);
    expect(pending.status).toBe(JournalEntryStatus.PENDING_APPROVAL);

    workflows.startApprovalProcess.mockResolvedValueOnce({ id: '77777777-7777-4777-8777-777777777778' });
    const draft = await postTo(books, '2026-03-20', 'Borrador', [['bank', 999_999, 0], ['sales', 0, 999_999]]);
    await db.admin.query(`UPDATE journal_entries SET status = 'Draft' WHERE id = $1`, [draft.id]);
  };

  beforeAll(async () => {
    db = await openAppRoleHarness();
    const balances = new AccountBalancesService(db.uow);
    reporting = new FinancialReportingService(db.uow, balances, {} as never);
    entries = new JournalEntriesService(
      db.uow.getRepository(JournalEntry),
      db.uow.getRepository(JournalEntryAttachment),
      db.uow,
      {} as never,
      {} as never,
      workflows as never,
      new EventEmitter2(),
      { enforceLimit: jest.fn().mockResolvedValue(undefined) } as never,
      new JournalEntryNumberingService(numberSeriesFor(db.uow)),
      // The real audit trail: what a posting records is written in its own transaction, under RLS.
      new ChangeAuditAdapter(new AuditTrailService(db.uow.getRepository(AuditLog))),
      testExchangeRateResolver(db.uow),
    );

    company = await openBooks('Estados');
    neighbour = await openBooks('Vecina');
    await seedBooks(company);
    // The annual close of 2025, as the product posts it.
    const transfer = new ResultTransferService(entries, balances);
    await db.asTenant(company.organizationId, () =>
      db.uow.transaction((manager) =>
        transfer.transfer(
          manager,
          company.organizationId,
          { from: '2025-01-01', to: '2025-12-31', label: { key: 'ledger.result_transfer.fiscal_year', params: { from: '2025-01-01', to: '2025-12-31' } } },
          ACTOR,
        ),
      ),
    );
    await seedNoise(company);
    await postTo(neighbour, '2026-02-01', 'Venta de otra empresa', [['bank', 7_000_000, 0], ['sales', 0, 7_000_000]]);
  });

  afterAll(async () => {
    await deleteTestOrganizations(db.admin, company?.organizationId, neighbour?.organizationId);
    await db?.close();
  });

  const amounts = (lines: ReportAccountLine[]): Record<string, number> => Object.fromEntries(lines.map((line) => [line.code, line.amount]));
  const balanceSheet = (asOf: string, dimensions = {}, ledgerId?: string) => reporting.getBalanceSheet(company.organizationId, asOf, dimensions, ledgerId);
  const income = (from: string, to: string, dimensions = {}, ledgerId?: string) =>
    reporting.getIncomeStatement(company.organizationId, from, to, dimensions, ledgerId);

  describe('income statement', () => {
    it('adds up the open quarter, line by line and subtotal by subtotal', () =>
      db.asTenant(company.organizationId, async () => {
        const statement = await income('2026-01-01', '2026-03-31');

        expect(amounts(statement.revenue.sections.flatMap((section) => section.accounts))).toEqual({ '4100': 500_000, '4300': -25_000.5 });
        expect(statement.revenue.total).toBe(474_999.5);
        expect(amounts(statement.costOfSales.accounts)).toEqual({ '5100': 210_000 });
        expect(statement.grossProfit).toBe(264_999.5);
        expect(amounts(statement.operatingExpenses.accounts)).toEqual({ '5200': 90_000.25, '5300': 45_000, '5500': 12_000 });
        expect(statement.operatingExpenses.total).toBe(147_000.25);
        expect(statement.operatingIncome).toBe(117_999.25);
        expect(statement.netIncome).toBe(89_606.26);
      }));

    it('states other income and other expenses each in its own sense, and only their total as a net', () =>
      db.asTenant(company.organizationId, async () => {
        const { nonOperating } = await income('2026-01-01', '2026-03-31');

        expect(amounts(nonOperating.income.accounts)).toEqual({ '4900': 12_000.1 });
        expect(nonOperating.income.total).toBe(12_000.1);
        // An expense reads as the amount spent, whatever block of the statement it sits in: a reader
        // that adds up «the expenses» must not find some of them already subtracted.
        expect(amounts(nonOperating.expenses.accounts)).toEqual({ '5700': 7_251.05 });
        expect(nonOperating.expenses.total).toBe(7_251.05);
        expect(nonOperating.total).toBe(4_749.05);
      }));

    it('presents the income tax on its own line, after the result before tax (IAS 1.82)', () =>
      db.asTenant(company.organizationId, async () => {
        const statement = await income('2026-01-01', '2026-03-31');

        expect(statement.incomeBeforeTax).toBe(122_748.3);
        expect(amounts(statement.incomeTax.accounts)).toEqual({ '5950': 33_142.04 });
        expect(statement.incomeTax.total).toBe(33_142.04);
        expect(statement.netIncome).toBe(89_606.26);
      }));

    it('gives consumers every income and expense account once, all in their natural sense', () =>
      db.asTenant(company.organizationId, async () => {
        const statement = await income('2026-01-01', '2026-03-31');

        expect(amounts(revenueAccounts(statement))).toEqual({ '4100': 500_000, '4300': -25_000.5, '4900': 12_000.1 });
        expect(amounts(expenseAccounts(statement))).toEqual({
          '5100': 210_000,
          '5200': 90_000.25,
          '5300': 45_000,
          '5500': 12_000,
          '5700': 7_251.05,
          '5950': 33_142.04,
        });
      }));

    it('still reads the year that was closed, instead of the zeroes its closing entry leaves', () =>
      db.asTenant(company.organizationId, async () => {
        const statement = await income('2025-01-01', '2025-12-31');

        expect(statement.revenue.total).toBe(200_000);
        expect(statement.grossProfit).toBe(120_000);
        expect(statement.operatingIncome).toBe(42_000);
        expect(statement.incomeBeforeTax).toBe(42_000);
        expect(statement.netIncome).toBe(30_660);
      }));

    it('spans the close: the two periods together are the sum of the two results', () =>
      db.asTenant(company.organizationId, async () => {
        expect((await income('2025-01-01', '2026-03-31')).netIncome).toBe(120_266.26);
      }));

    it('counts both ends of the period and nothing beyond them', () =>
      db.asTenant(company.organizationId, async () => {
        expect((await income('2026-01-20', '2026-01-20')).revenue.total).toBe(500_000);
        expect((await income('2026-01-21', '2026-02-02')).revenue.total).toBe(0);
        expect((await income('2026-01-01', '2026-04-01')).revenue.total).toBe(475_999.5);
      }));

    it('reads one cost centre when asked for it', () =>
      db.asTenant(company.organizationId, async () => {
        const north = await income('2026-01-01', '2026-03-31', NORTH);
        expect(north.revenue.total).toBe(300_000);
        expect(north.operatingExpenses.total).toBe(60_000.1);
        expect(north.netIncome).toBe(239_999.9);

        const south = await income('2026-01-01', '2026-03-31', SOUTH);
        expect(south.netIncome).toBe(169_999.85);
      }));

    it('keeps each ledger to its own entries', () =>
      db.asTenant(company.organizationId, async () => {
        const fiscal = await income('2026-01-01', '2026-03-31', {}, company.secondLedgerId);
        expect(fiscal.revenue.total).toBe(0);
        expect(amounts(fiscal.operatingExpenses.accounts)).toEqual({ '5500': 3_000 });
        expect(fiscal.netIncome).toBe(-3_000);
      }));

    it('refuses a period that runs backwards instead of answering with zeroes', () =>
      db.asTenant(company.organizationId, async () => {
        await expect(income('2026-03-31', '2026-01-01')).rejects.toMatchObject({
          messageKey: 'validation.constraints.period_start_after_end',
        });
      }));
  });

  describe('balance sheet', () => {
    it('adds up the open quarter, with the depreciation subtracted from the assets', () =>
      db.asTenant(company.organizationId, async () => {
        const sheet = await balanceSheet('2026-03-31');

        expect(sheet.assets.sections.map((section) => [section.category, section.subtotal])).toEqual([
          [AccountCategory.CURRENT_ASSET, 1_890_048.21],
          [AccountCategory.NON_CURRENT_ASSET, 180_000],
        ]);
        expect(amounts(sheet.assets.sections.flatMap((section) => section.accounts))).toEqual({
          '1120': 1_535_748.8,
          '1130': 160_499.41,
          '1140': 120_000,
          '1150': 73_800,
          '1210': 240_000,
          '1220': -60_000,
        });
        expect(sheet.assets.total).toBe(2_070_048.21);

        expect(sheet.liabilities.sections.map((section) => [section.category, section.subtotal])).toEqual([
          [AccountCategory.CURRENT_LIABILITY, 649_781.95],
          [AccountCategory.NON_CURRENT_LIABILITY, 300_000],
        ]);
        expect(amounts(sheet.liabilities.sections.flatMap((section) => section.accounts))).toEqual({
          '2110': 483_800,
          '2130': 121_499.91,
          '2150': 44_482.04,
          '2210': 300_000,
        });
        expect(sheet.liabilities.total).toBe(949_781.95);
      }));

    it('carries last year’s result in retained earnings and this year’s apart, once each', () =>
      db.asTenant(company.organizationId, async () => {
        const { equity, totalLiabilitiesAndEquity, isBalanced, outOfBalanceBy } = await balanceSheet('2026-03-31');

        expect(amounts(equity.sections.flatMap((section) => section.accounts))).toEqual({ '3100': 1_000_000, '3300': 30_660 });
        expect(equity.unclosedResult).toBe(89_606.26);
        expect(equity.total).toBe(1_120_266.26);
        expect(totalLiabilitiesAndEquity).toBe(2_070_048.21);
        expect(isBalanced).toBe(true);
        expect(outOfBalanceBy).toBe(0);
      }));

    it('is the same company the day before its year closes and the day it does', () =>
      db.asTenant(company.organizationId, async () => {
        const before = await balanceSheet('2025-12-30');
        expect(before.assets.total).toBe(1_633_000);
        expect(before.liabilities.total).toBe(513_000);
        expect(before.equity.unclosedResult).toBe(120_000);
        expect(before.isBalanced).toBe(true);

        const closed = await balanceSheet('2025-12-31');
        expect(closed.assets.total).toBe(1_555_000);
        expect(closed.liabilities.total).toBe(524_340);
        expect(closed.equity.unclosedResult).toBe(0);
        expect(closed.equity.total).toBe(1_030_660);
        expect(closed.isBalanced).toBe(true);
      }));

    it('counts an entry from its own date on', () =>
      db.asTenant(company.organizationId, async () => {
        expect((await balanceSheet('2026-04-01')).assets.total).toBe(2_071_048.21);
      }));

    it('keeps each ledger to its own entries', () =>
      db.asTenant(company.organizationId, async () => {
        const fiscal = await balanceSheet('2026-03-31', {}, company.secondLedgerId);
        expect(fiscal.assets.total).toBe(-3_000);
        expect(fiscal.equity.unclosedResult).toBe(-3_000);
        expect(fiscal.isBalanced).toBe(true);
      }));

    it('says so when the books do not balance, and by how much', () =>
      db.asTenant(company.organizationId, async () => {
        // One cost centre is a slice of the books, not a set of them: the sale's receivable carries no
        // centre, so what is left does not balance and the statement must not pretend it does.
        const slice = await balanceSheet('2026-03-31', NORTH);
        expect(slice.assets.total).toBe(0);
        expect(slice.equity.unclosedResult).toBe(239_999.9);
        expect(slice.isBalanced).toBe(false);
        expect(slice.outOfBalanceBy).toBe(-239_999.9);
      }));
  });

  describe('the statements against each other', () => {
    it('the result of the open year is the one the balance sheet carries as not yet closed', () =>
      db.asTenant(company.organizationId, async () => {
        const [sheet, statement] = [await balanceSheet('2026-03-31'), await income('2026-01-01', '2026-03-31')];
        expect(sheet.equity.unclosedResult).toBe(statement.netIncome);
      }));

    it('the trial balance opens with last year’s closing balances and ends in the balance sheet’s', () =>
      db.asTenant(company.organizationId, async () => {
        const trial = await reporting.getTrialBalance(company.organizationId, '2026-01-01', '2026-03-31');
        const row = (code: string) => trial.rows.find((account) => account.code === code);

        expect(row('1120')).toMatchObject({ openingDebit: 1_266_000, closingDebit: 1_535_748.8, closingCredit: 0 });
        expect(row('1220')).toMatchObject({ openingCredit: 48_000, closingCredit: 60_000 });
        expect(row('3300')).toMatchObject({ openingCredit: 30_660, closingCredit: 30_660 });
        // The result accounts start the year at zero because the close emptied them.
        expect(row('4100')).toMatchObject({ openingCredit: 0, periodCredit: 500_000, closingCredit: 500_000 });
        expect(row('5950')).toMatchObject({ openingDebit: 0, periodDebit: 33_142.04 });
        expect(trial.totals).toMatchObject({ closingDebit: 2_552_442.05, closingCredit: 2_552_442.05 });
      }));
  });
});
