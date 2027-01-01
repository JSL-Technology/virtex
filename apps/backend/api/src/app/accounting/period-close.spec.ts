import { numberSeriesFor } from '../shared/number-series/number-series.testing';
import { AccountDefaults } from '../chart-of-accounts/entities/account-defaults.entity';
import { OrgSettingsService } from '../organizations/services/org-settings.service';
import { JournalLookupService } from '../journal-entries/services/journal-lookup.service';
import { AssetPostingService } from '../fixed-assets/asset-posting.service';
import { OrganizationSettings } from '../organizations/entities/organization-settings.entity';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Ledger } from './entities/ledger.entity';
import { Journal } from '../journal-entries/entities/journal.entity';
import { Account } from '../chart-of-accounts/entities/account.entity';
import {
  AccountCategory,
  AccountNature,
  AccountRole,
  AccountType,
} from '../chart-of-accounts/enums/account-enums';
import { AccountingPeriod, PeriodStatus } from './entities/accounting-period.entity';
import { Dimension } from '../dimensions/entities/dimension.entity';
import { DimensionValue } from '../dimensions/entities/dimension-value.entity';
import { DimensionRule } from '../dimensions/entities/dimension-rule.entity';
import {
  JournalEntry,
  JournalEntryStatus,
  JournalEntryType,
} from '../journal-entries/entities/journal-entry.entity';
import { JournalEntryAttachment } from '../journal-entries/entities/journal-entry-attachment.entity';
import { JournalEntriesService } from '../journal-entries/journal-entries.service';
import { JournalEntryNumberingService } from '../journal-entries/journal-entry-numbering.service';
import { AuditTrailService } from '../audit/audit.service';
import { ChangeAuditAdapter } from '../audit/access-audit.adapter';
import { AuditLog } from '../audit/entities/audit-log.entity';
import { AccountBalancesService } from '../chart-of-accounts/account-balances.service';
import { FinancialReportingService } from '../financial-reporting/financial-reporting.service';
import { PeriodClosingService } from './period-closing.service';
import { YearEndCloseService } from './year-end-close.service';
import { FiscalYear, FiscalYearStatus } from './entities/fiscal-year.entity';
import { AccountPeriodLock } from './entities/account-period-lock.entity';
import { CreateJournalEntryDto } from '../journal-entries/dto/create-journal-entry.dto';
import { ClosingAutomationService } from './closing-automation.service';
import { InflationAdjustmentService } from './inflation-adjustment.service';
import { PriceIndicesService } from '../currencies/price-indices.service';
import { ResultTransferService } from './result-transfer.service';
import { TaxBookService } from '../fixed-assets/tax-book.service';
import { I18nService } from '../i18n/i18n.service';
import { DepreciationService } from '../fixed-assets/depreciation.service';
import { DepreciationRunTrigger } from '../fixed-assets/entities/fixed-asset-depreciation-run.entity';
import { CurrencyRevaluationService } from './services/currency-revaluation.service';
import { ClosingChecklistService } from './closing-checklist.service';
import { JournalQueryService } from '../journal-entries/services/journal-query.service';
import { ClosingBlockerRegistry } from '../contracts/closing-blockers/closing-blocker.registry';
import { defaultFxTreatment } from '../contracts/accounting/fx-treatment.contract';
import { testExchangeRateResolver } from '../currencies/exchange-rate-resolver.testing';
import { SchedulerLockService } from '../shared/scheduler/scheduler-lock.service';
import { DepreciationMethod, FixedAsset, FixedAssetStatus } from '../fixed-assets/entities/fixed-asset.entity';
import { atInstant } from '../common/testing/clock';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';

/**
 * The period close, end to end, with the real pre-closing services.
 *
 * ## Why this suite exists separately from `ledger-integrity.spec.ts`
 *
 * That suite constructs `PeriodClosingService` with
 * `{ runPreClosingTasks: jest.fn().mockResolvedValue(undefined) }` in place of
 * `ClosingAutomationService`. Its assertions about closing are therefore assertions about a close
 * that skips depreciation and revaluation — and the close, in production, **never got past them**:
 * `ClosingAutomationService` handed `period.endDate` to the depreciation run, which called
 * `getUTCFullYear()` on what is a string at run time, and every close in every tenant died with
 * `date.getUTCFullYear is not a function`.
 *
 * A stub is the right call when the collaborator is exercised elsewhere. It was not exercised
 * anywhere. So this suite wires the real `DepreciationService`, `CurrencyRevaluationService` and
 * `SchedulerLockService` and closes a period with an asset on the books — which is the shape of the
 * failure, and the only shape that would have caught it.
 */
describeWithDb('closing a period, with the pre-closing tasks that actually run', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let entries: JournalEntriesService;
  let balances: AccountBalancesService;
  let reporting: FinancialReportingService;
  let closing: PeriodClosingService;
  let revaluation: CurrencyRevaluationService;
  let checklist: ClosingChecklistService;
  let yearEnd: YearEndCloseService;

  let organizationId: string;
  let ledgerId: string;
  let generalJournalId: string;
  const account: Record<string, string> = {};
  let januaryId: string;
  let februaryId: string;
  let fiscalYearId: string;

  const ACTOR = '11111111-1111-4111-8111-111111111111';
  const ctx = { actorUserId: ACTOR };

  // Currencies of this suite's own. The rate table is shared by every suite and Jest runs suites in
  // parallel workers against one database: the treasury suite deletes every USD→DOP quote after
  // each of its tests, so with USD here the closing rate this suite had just written could vanish
  // before the revaluation read it — `closing_rate_missing` in CI, never on a quiet machine. And
  // the "no rate" case cannot rely on nobody else having quoted CHF. A code with a digit is never an
  // ISO 4217 code, so no other suite, and no published rate, can be using these.
  const RATED = 'R0V'; // quoted at 60 on 31 January
  const UNRATED = 'R0N'; // never quoted
  /** The closing quote the revaluation reads. Idempotent: the tests that need it each publish it. */
  const publishClosingRate = () =>
    db.admin.query(
      `INSERT INTO exchange_rate ("fromCurrency", "toCurrency", rate, date) VALUES ($1, 'DOP', 60, '2026-01-31')
       ON CONFLICT ("fromCurrency", "toCurrency", date, rate_type) DO UPDATE SET rate = EXCLUDED.rate`,
      [RATED],
    );

  beforeAll(async () => {
    db = await openAppRoleHarness();

    const audit = new AuditTrailService(db.uow.getRepository(AuditLog));
    balances = new AccountBalancesService(db.uow);
    reporting = new FinancialReportingService(
      db.uow,
      balances,
      // El SERVICIO real, no un doble: los informes leen de él la moneda funcional del inquilino,
      // y un doble devolvería la que la prueba quisiera en vez de la que el inquilino tiene.
      // Este tercer argumento llegó con la separación modular de septiembre y el spec se quedó
      // llamando con dos, así que dejó de compilar y no se ha ejecutado desde entonces.
      new OrgSettingsService(db.uow.getRepository(OrganizationSettings)),
    );

    const workflows = { startApprovalProcess: jest.fn().mockResolvedValue(null), announcePending: jest.fn() };
    const saas = { enforceLimit: jest.fn().mockResolvedValue(undefined) };

    entries = new JournalEntriesService(
      db.uow.getRepository(JournalEntry),
      db.uow.getRepository(JournalEntryAttachment),
      db.uow,
      {} as never,
      {} as never,
      workflows as never,
      new EventEmitter2(),
      saas as never,
      new JournalEntryNumberingService(numberSeriesFor(db.uow)),
      new ChangeAuditAdapter(audit),
      testExchangeRateResolver(db.uow),
    );

    const schedulerLock = new SchedulerLockService(db.uow);
    // Cinco argumentos, y el primero ya no es el servicio de asientos sino `AssetPostingService`,
    // que es la envoltura que aplica el puerto de contabilización a los activos. Ese cambio llegó
    // con `DepreciationPort` —el que rompió el ciclo Accounting↔FixedAssets— y dejó este spec sin
    // compilar.
    const depreciation = new DepreciationService(
      new AssetPostingService(entries),
      schedulerLock,
      db.uow,
      new JournalLookupService(db.uow.getRepository(Journal)),
      new TaxBookService(db.uow, new I18nService()),
    );
    // The real resolver, on the real data source. Stubbing it would put back exactly the kind of
    // gap that let the close crash in production while this suite's ancestor passed.
    const rateResolver = testExchangeRateResolver(db.uow);
    // Seis argumentos desde la separación modular de septiembre: la revaluación lee la moneda
    // funcional del inquilino y resuelve su diario por código en vez de recibirlos hechos. El spec
    // se quedó con cuatro y dejó de compilar, así que el cierre de periodo —el proceso que este
    // archivo existe para proteger— no se ha ejecutado desde entonces.
    revaluation = new CurrencyRevaluationService(
      entries,
      balances,
      rateResolver,
      db.uow,
      new JournalLookupService(db.uow.getRepository(Journal)),
    );

    // The restatement for inflation, real: a company of a market without one is never restated,
    // and the close must not need an index to close it.
    const inflation = new InflationAdjustmentService(
      db.uow,
      entries,
      new PriceIndicesService(db.uow),
      new JournalLookupService(db.uow.getRepository(Journal)),
    );
    checklist = new ClosingChecklistService(
      db.uow,
      new JournalQueryService(db.uow),
      new ClosingBlockerRegistry(),
      revaluation,
      inflation,
    );

    closing = new PeriodClosingService(
      db.uow.getRepository(AccountingPeriod),
      db.uow.getRepository(AccountPeriodLock),
      entries,
      balances,
      db.uow,
      new ChangeAuditAdapter(audit),
      new ClosingAutomationService(depreciation, revaluation, inflation),
    );
    yearEnd = new YearEndCloseService(
      db.uow,
      new ChangeAuditAdapter(audit),
      new ResultTransferService(entries, balances),
      entries,
    );
  });

  afterAll(async () => {
    if (organizationId) {
      await deleteTestOrganizations(db?.admin, organizationId);
    }
    if (db?.admin.isInitialized) {
      await db.admin.query(`DELETE FROM exchange_rate WHERE "fromCurrency" IN ($1, $2)`, [RATED, UNRATED]);
      await db?.close();
    }
  });

  beforeEach(async () => {
    organizationId = await createTestOrganization(db.admin, 'Cierre');

    const ledger = await db.admin.getRepository(Ledger).save(
      db.uow.getRepository(Ledger).create({
        organizationId,
        name: 'Libro principal',
        currency: 'DOP',
        isDefault: true,
        isActive: true,
      }),
    );
    ledgerId = ledger.id;

    const journals = await db.admin.getRepository(Journal).save([
      { organizationId, code: 'GENERAL', name: 'Diario general', type: 'GENERAL' as const },
      { organizationId, code: 'CIERRE', name: 'Diario de cierre', type: 'GENERAL' as const },
      { organizationId, code: 'DEPREC', name: 'Diario de depreciación', type: 'GENERAL' as const },
    ]);
    generalJournalId = journals[0].id;

    const make = async (
      key: string,
      code: string,
      name: string,
      type: AccountType,
      category: AccountCategory,
      nature: AccountNature,
      systemRole: AccountRole | null = null,
    ) => {
      const saved = await db.admin.getRepository(Account).save(
        db.uow.getRepository(Account).create({
          effectiveFrom: '2000-01-01',
          organizationId,
          code,
          name: { es: name },
          type,
          category,
          nature,
          systemRole,
          isPostable: true,
          isActive: true,
          // As the chart-of-accounts service writes it: the treatment its type and role call for
          // (FIN-AC-03). Without it every account is held at its historical rate.
          fxTreatment: defaultFxTreatment(type, systemRole),
        }),
      );
      account[key] = saved.id;
    };

    await make('cash', '1101', 'Efectivo', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT, AccountRole.CASH);
    await make('equipment', '1501', 'Equipos', AccountType.ASSET, AccountCategory.NON_CURRENT_ASSET, AccountNature.DEBIT);
    await make('accumulated', '1591', 'Depreciación acumulada', AccountType.ASSET, AccountCategory.NON_CURRENT_ASSET, AccountNature.CREDIT, AccountRole.ACCUMULATED_DEPRECIATION);
    await make('retained', '3201', 'Resultados acumulados', AccountType.EQUITY, AccountCategory.RETAINED_EARNINGS, AccountNature.CREDIT, AccountRole.RETAINED_EARNINGS);
    await make('revenue', '4101', 'Ingresos por ventas', AccountType.REVENUE, AccountCategory.OPERATING_REVENUE, AccountNature.CREDIT, AccountRole.SALES_REVENUE);
    await make('expense', '5101', 'Gastos operativos', AccountType.EXPENSE, AccountCategory.OPERATING_EXPENSE, AccountNature.DEBIT);
    await make('depreciation', '5201', 'Gasto por depreciación', AccountType.EXPENSE, AccountCategory.OPERATING_EXPENSE, AccountNature.DEBIT, AccountRole.DEPRECIATION_EXPENSE);
    await make('forex', '5901', 'Diferencia cambiaria', AccountType.EXPENSE, AccountCategory.NON_OPERATING_EXPENSE, AccountNature.DEBIT, AccountRole.FOREX_GAIN_LOSS);
    // Not money: a prepayment is used up in services, an advance settled by delivering goods.
    await make('prepaid', '1401', 'Gastos pagados por anticipado', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT);
    await make('advances', '2301', 'Anticipos de clientes', AccountType.LIABILITY, AccountCategory.CURRENT_LIABILITY, AccountNature.CREDIT, AccountRole.CUSTOMER_ADVANCES);
    // Untagged on purpose: a company «has» the unrealised-difference account when it is configured
    // or carries that role (`determineAccounts`, ARQ-01). Tagged here, every company of this suite
    // would have it and the tests of a company without one would prove nothing.
    await make('unrealized', '5902', 'Diferencia cambiaria no realizada', AccountType.EXPENSE, AccountCategory.NON_OPERATING_EXPENSE, AccountNature.DEBIT);

    await db.admin.getRepository(OrganizationSettings).save(
      db.uow.getRepository(OrganizationSettings).create({ organizationId, baseCurrency: 'DOP' }),
    );
    // The accounts the close posts to, in chart-of-accounts' own table since ARQ-03.
    await db.admin.getRepository(AccountDefaults).save(
      db.uow.getRepository(AccountDefaults).create({
        organizationId,
        defaultRetainedEarningsAccountId: account['retained'],
        defaultForexGainLossAccountId: account['forex'],
        defaultDepreciationExpenseAccountId: account['depreciation'],
        defaultAccumulatedDepreciationAccountId: account['accumulated'],
      }),
    );

    const periods = await db.admin.getRepository(AccountingPeriod).save([
      { organizationId, name: 'Enero 2026', startDate: '2026-01-01' as unknown as Date, endDate: '2026-01-31' as unknown as Date, status: PeriodStatus.OPEN },
      { organizationId, name: 'Febrero 2026', startDate: '2026-02-01' as unknown as Date, endDate: '2026-02-28' as unknown as Date, status: PeriodStatus.OPEN },
    ]);
    januaryId = periods[0].id;
    februaryId = periods[1].id;

    const fy = await db.admin.getRepository(FiscalYear).save(
      db.uow.getRepository(FiscalYear).create({
        organizationId,
        startDate: '2026-01-01' as unknown as Date,
        endDate: '2026-02-28' as unknown as Date,
        status: FiscalYearStatus.OPEN,
      }),
    );
    fiscalYearId = fy.id;
  });

  afterEach(async () => {
    await deleteTestOrganizations(db?.admin, organizationId);
  });

  const post = (
    date: string,
    description: string,
    lines: { accountId: string; debit?: number; credit?: number }[],
  ): Promise<JournalEntry> =>
    entries.create(
      {
        date,
        description,
        journalId: generalJournalId,
        lines: lines.map((line) => ({
          accountId: line.accountId,
          debit: line.debit ?? 0,
          credit: line.credit ?? 0,
        })),
      } as CreateJournalEntryDto,
      organizationId,
      ctx,
    );

  // In service from the first of January: the January close is responsible for exactly one month.
  const addAsset = () =>
    db.admin.getRepository(FixedAsset).save(
      db.uow.getRepository(FixedAsset).create({
        organizationId,
        number: `AF-2026-${Math.random().toString(36).slice(2, 8)}`,
        name: 'Servidor',
        description: 'Servidor de aplicaciones',
        cost: 120_000,
        residualValue: 0,
        accumulatedDepreciation: 0,
        bookValue: 120_000,
        usefulLifeMonths: 60,
        depreciationMethod: DepreciationMethod.STRAIGHT_LINE,
        acquisitionDate: '2026-01-01',
        inServiceDate: '2026-01-01',
        status: FixedAssetStatus.IN_USE,
        assetAccountId: account['equipment'],
        accumulatedDepreciationAccountId: account['accumulated'],
      }),
    );

  // ─────────────────────────────────────────────────────────────────────────

  /** Only the clock is frozen: the database, its pool and its timers run as they do. */
  const frozenAt = (instant: string) =>
    jest.useFakeTimers({
      now: Date.parse(instant),
      doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'hrtime', 'performance'],
    });

  /**
   * F-45. The status bar's period was the server's UTC day's: at 22:00 on 31 December in Santo
   * Domingo it already showed January, a period the company had not reached.
   */
  it("names the period the company's today falls in, not the server's", async () => {
    const company = await createTestOrganization(db.admin, 'Cierre-hoy');
    try {
      await db.admin.getRepository(AccountingPeriod).save(
        [
          ['2026-12-01', '2026-12-31', 'Diciembre'],
          ['2027-01-01', '2027-01-31', 'Enero'],
        ].map(([startDate, endDate, name]) => ({
          organizationId: company,
          name,
          startDate: startDate as unknown as Date,
          endDate: endDate as unknown as Date,
          status: PeriodStatus.OPEN,
        })),
      );
      // 02:00 UTC on 1 January 2027 is 22:00 on 31 December in Santo Domingo.
      frozenAt('2027-01-01T02:00:00Z');
      const period = await db.asTenant(company, () => closing.currentPeriod(company));
      expect(period?.name).toBe('Diciembre');
    } finally {
      jest.useRealTimers();
      await deleteTestOrganizations(db?.admin, company);
    }
  });

  /**
   * F-45. An index value was «future» by the server's UTC month: on the last evening of a month
   * in Buenos Aires, the next month's index was taken as already published.
   */
  it("refuses an index value for a month its publisher's country has not reached", () => {
    const indices = new PriceIndicesService(db.uow);
    const series = indices.catalogue().find((each) => each.country === 'AR');
    if (!series) throw new Error('no Argentine price index series');
    // 02:00 UTC on 1 January 2027 is 23:00 on 31 December in Buenos Aires.
    frozenAt('2027-01-01T02:00:00Z');
    try {
      expect(() => indices.validateEntries(series.code, [{ period: '2027-01', value: '100' }])).toThrow(
        expect.objectContaining({ messageKey: 'price_indices.period_in_future' }),
      );
      expect(() => indices.validateEntries(series.code, [{ period: '2026-12', value: '100' }])).not.toThrow();
    } finally {
      jest.useRealTimers();
    }
  });

  it('closes a period whose tenant has fixed assets, instead of throwing on the date', () =>
    db.asTenant(organizationId, async () => {
      await addAsset();
      await post('2026-01-10', 'Venta', [
        { accountId: account['cash'], debit: 20_000 },
        { accountId: account['revenue'], credit: 20_000 },
      ]);

      await expect(
        closing.closePeriod(januaryId, organizationId, ACTOR),
      ).resolves.toMatchObject({ status: PeriodStatus.CLOSED });
    }));

  it('posts the month of depreciation the close is responsible for', () =>
    db.asTenant(organizationId, async () => {
      await addAsset();
      await post('2026-01-10', 'Venta', [
        { accountId: account['cash'], debit: 20_000 },
        { accountId: account['revenue'], credit: 20_000 },
      ]);

      await closing.closePeriod(januaryId, organizationId, ACTOR);

      // 120 000 over 60 months.
      const charge = await balances.balanceOf(account['depreciation'], {
        organizationId,
        ledgerId,
        asOf: '2026-01-31',
      });
      expect(charge).toBe(2_000);
    }));

  /**
   * An asset due a month that the run cannot charge is expense missing from the period being
   * closed. The close used to record «depreciation performed» and close the month without it
   * (AUDIT-004); it now refuses, names the asset, and leaves nothing behind.
   */
  it('refuses to close while an asset due depreciation cannot be charged, and leaves nothing posted', () =>
    db.asTenant(organizationId, async () => {
      const charged = await addAsset();
      const orphan = await addAsset();
      // The orphan has no expense account of its own, and the company none to fall back on.
      await db.uow.getRepository(AccountDefaults).update({ organizationId }, { defaultDepreciationExpenseAccountId: null });
      await db.admin.query(`UPDATE accounts SET system_role = NULL WHERE id = $1`, [account['depreciation']]);
      await db.uow.getRepository(FixedAsset).update({ id: charged.id }, { depreciationExpenseAccountId: account['depreciation'] });

      await expect(closing.closePeriod(januaryId, organizationId, ACTOR)).rejects.toMatchObject({
        messageKey: 'accounting.period_close.depreciation_incomplete',
        params: expect.objectContaining({ count: 1, assets: expect.stringContaining(orphan.number) }),
      });

      // Atomic: the month stays open, and the asset that COULD be charged was not left charged alone.
      const period = await db.uow.getRepository(AccountingPeriod).findOneByOrFail({ id: januaryId });
      expect(period.status).toBe(PeriodStatus.OPEN);
      expect(await balances.balanceOf(account['depreciation'], { organizationId, ledgerId, asOf: '2026-01-31' })).toBe(0);
      const [{ runs }] = await db.admin.query(
        `SELECT count(*)::int AS runs FROM fixed_asset_depreciation_runs WHERE organization_id = $1`,
        [organizationId],
      );
      expect(runs).toBe(0);

      // Fixed, it closes and charges both.
      await db.uow.getRepository(FixedAsset).update({ id: orphan.id }, { depreciationExpenseAccountId: account['depreciation'] });
      await expect(closing.closePeriod(januaryId, organizationId, ACTOR)).resolves.toMatchObject({ status: PeriodStatus.CLOSED });
      expect(await balances.balanceOf(account['depreciation'], { organizationId, ledgerId, asOf: '2026-01-31' })).toBe(4_000);
    }));

  it('does not charge the same month twice when the close runs after the scheduler', () =>
    db.asTenant(organizationId, async () => {
      const depreciation = new DepreciationService(
        new AssetPostingService(entries),
        new SchedulerLockService(db.uow),
        db.uow,
        new JournalLookupService(db.uow.getRepository(Journal)),
        new TaxBookService(db.uow, new I18nService()),
      );
      await addAsset();
      await post('2026-01-10', 'Venta', [
        { accountId: account['cash'], debit: 20_000 },
        { accountId: account['revenue'], credit: 20_000 },
      ]);

      await depreciation.runMonthlyDepreciation(organizationId, '2026-01-31', { trigger: DepreciationRunTrigger.SCHEDULE, ranByUserId: null });
      await closing.closePeriod(januaryId, organizationId, ACTOR);

      const charge = await balances.balanceOf(account['depreciation'], {
        organizationId,
        ledgerId,
        asOf: '2026-01-31',
      });
      expect(charge).toBe(2_000);
    }));

  it('leaves the income statement of a closed month readable', () =>
    db.asTenant(organizationId, async () => {
      await post('2026-01-10', 'Venta', [
        { accountId: account['cash'], debit: 20_000 },
        { accountId: account['revenue'], credit: 20_000 },
      ]);
      await post('2026-01-20', 'Gasto', [
        { accountId: account['expense'], debit: 7_000 },
        { accountId: account['cash'], credit: 7_000 },
      ]);

      await closing.closePeriod(januaryId, organizationId, ACTOR);

      const statement = await reporting.getIncomeStatement(
        organizationId,
        '2026-01-01',
        '2026-01-31',
      );
      expect(statement.revenue.total).toBe(20_000);
      expect(statement.operatingExpenses.total).toBe(7_000);
      expect(statement.netIncome).toBe(13_000);
    }));

  it('leaves a year-to-date income statement readable across a closed month', () =>
    db.asTenant(organizationId, async () => {
      await post('2026-01-10', 'Venta de enero', [
        { accountId: account['cash'], debit: 20_000 },
        { accountId: account['revenue'], credit: 20_000 },
      ]);
      await closing.closePeriod(januaryId, organizationId, ACTOR);
      await post('2026-02-10', 'Venta de febrero', [
        { accountId: account['cash'], debit: 5_000 },
        { accountId: account['revenue'], credit: 5_000 },
      ]);

      const statement = await reporting.getIncomeStatement(
        organizationId,
        '2026-01-01',
        '2026-02-28',
      );
      expect(statement.revenue.total).toBe(25_000);
      expect(statement.netIncome).toBe(25_000);
    }));

  it('does not move the result to retained earnings on a monthly close', () =>
    db.asTenant(organizationId, async () => {
      await post('2026-01-10', 'Venta', [
        { accountId: account['cash'], debit: 20_000 },
        { accountId: account['revenue'], credit: 20_000 },
      ]);
      await closing.closePeriod(januaryId, organizationId, ACTOR);

      const retained = await balances.balanceOf(account['retained'], {
        organizationId,
        ledgerId,
        asOf: '2026-01-31',
      });
      expect(retained).toBe(0);

      const closingEntries = await db.uow.getRepository(JournalEntry).count({
        where: { organizationId, entryType: JournalEntryType.CLOSING_ENTRY },
      });
      expect(closingEntries).toBe(0);
    }));

  it('moves the result to retained earnings when the fiscal year closes', () =>
    db.asTenant(organizationId, async () => {
      await post('2026-01-10', 'Venta', [
        { accountId: account['cash'], debit: 20_000 },
        { accountId: account['revenue'], credit: 20_000 },
      ]);
      await post('2026-02-10', 'Gasto', [
        { accountId: account['expense'], debit: 7_000 },
        { accountId: account['cash'], credit: 7_000 },
      ]);

      await closing.closePeriod(januaryId, organizationId, ACTOR);
      await closing.closePeriod(februaryId, organizationId, ACTOR);
      await yearEnd.closeFiscalYear({ fiscalYearId }, organizationId, ACTOR);

      // Signed: equity is negative under `debit − credit`, so a 13 000 profit reads as −13 000.
      const retained = await balances.balanceOf(account['retained'], {
        organizationId,
        ledgerId,
        asOf: '2026-02-28',
      });
      expect(retained).toBe(-13_000);

      // And the profit-and-loss accounts are back to zero.
      const revenue = await balances.balanceOf(account['revenue'], {
        organizationId,
        ledgerId,
        asOf: '2026-02-28',
      });
      expect(revenue).toBe(0);
    }));

  /**
   * The annual close with analytical accounting on (FIN-AC-01).
   *
   * It did not work at all. `readiness` answered `canClose: true` and the close answered 400:
   * `journal_entries.account_code_p2_requires_mandatory_dimension`, because the closing entry had
   * one untagged line per account and a mandatory dimension rule refused it. The only way out of
   * the product was to delete the rule. And where no rule existed, the close still left the profit
   * and loss BY COST CENTRE untouched: a single line of 100 does not cancel 60 on one centre and
   * 40 on another.
   *
   * The close now works by (account × dimension combination), so the rule is satisfied by
   * construction and every centre returns to zero.
   */
  it('closes the year of a tenant with a mandatory dimension rule, centre by centre', () =>
    db.asTenant(organizationId, async () => {
      const dimension = await db.uow.getRepository(Dimension).save(
        db.uow.getRepository(Dimension).create({ organizationId, name: 'Centro de costo', isActive: true }),
      );
      for (const value of ['A', 'B']) {
        await db.uow.getRepository(DimensionValue).save(
          db.uow.getRepository(DimensionValue).create({ dimensionId: dimension.id, value, isActive: true }),
        );
      }
      // Mandatory on the expense account: every line that touches it must say which centre it is.
      await db.uow.getRepository(DimensionRule).save(
        db.uow.getRepository(DimensionRule).create({
          accountId: account['expense'],
          dimensionId: dimension.id,
          isRequired: true,
        }),
      );

      const tagged = (code: string) => ({ 'Centro de costo': code });
      await post('2026-01-10', 'Venta', [
        { accountId: account['cash'], debit: 20_000 },
        { accountId: account['revenue'], credit: 20_000 },
      ]);
      await entries.create(
        {
          date: '2026-01-15',
          description: 'Gasto por centro',
          journalId: generalJournalId,
          lines: [
            { accountId: account['expense'], debit: 6_000, credit: 0, dimensions: tagged('A') },
            { accountId: account['expense'], debit: 4_000, credit: 0, dimensions: tagged('B') },
            { accountId: account['cash'], debit: 0, credit: 10_000 },
          ],
        } as CreateJournalEntryDto,
        organizationId,
        ctx,
      );

      await closing.closePeriod(januaryId, organizationId, ACTOR);
      await closing.closePeriod(februaryId, organizationId, ACTOR);

      // It used to throw here.
      await expect(yearEnd.closeFiscalYear({ fiscalYearId }, organizationId, ACTOR)).resolves.toMatchObject({
        status: FiscalYearStatus.CLOSED,
      });

      const expenseIn = (dimensions?: Record<string, string>) =>
        balances.balanceOf(account['expense'], { organizationId, ledgerId, asOf: '2026-02-28', dimensions });

      // Every centre back to zero, not just the total.
      await expect(expenseIn(tagged('A'))).resolves.toBe(0);
      await expect(expenseIn(tagged('B'))).resolves.toBe(0);
      await expect(expenseIn()).resolves.toBe(0);

      // And the result landed in retained earnings, attributed to the centre that produced it:
      // 20 000 of revenue with no centre, 6 000 and 4 000 of expense with one each.
      const retainedIn = (dimensions?: Record<string, string>) =>
        balances.balanceOf(account['retained'], { organizationId, ledgerId, asOf: '2026-02-28', dimensions });
      await expect(retainedIn(tagged('A'))).resolves.toBe(6_000);
      await expect(retainedIn(tagged('B'))).resolves.toBe(4_000);
      await expect(retainedIn()).resolves.toBe(-10_000);
    }));

  /**
   * The annual-close screen asks before it offers the button (QA M-09): what is in the way, and
   * what the close will move to retained earnings.
   */
  it('reports what stands in the way of the year close, and the result it will transfer', () =>
    db.asTenant(organizationId, async () => {
      await post('2026-01-10', 'Venta', [
        { accountId: account['cash'], debit: 20_000 },
        { accountId: account['revenue'], credit: 20_000 },
      ]);
      await post('2026-02-10', 'Gasto', [
        { accountId: account['expense'], debit: 7_000 },
        { accountId: account['cash'], credit: 7_000 },
      ]);

      const before = await yearEnd.readiness(fiscalYearId, organizationId);
      expect(before.canClose).toBe(false);
      expect(before.checks.find((c) => c.id === 'periods_closed')).toMatchObject({ ok: false, params: { count: 2 } });
      expect(before.result).toEqual({ result: 13_000, accounts: 2 });

      await closing.closePeriod(januaryId, organizationId, ACTOR);
      await closing.closePeriod(februaryId, organizationId, ACTOR);
      const ready = await yearEnd.readiness(fiscalYearId, organizationId);
      expect(ready.checks.filter((c) => c.blocking && !c.ok)).toEqual([]);
      expect(ready.canClose).toBe(true);

      await yearEnd.closeFiscalYear({ fiscalYearId }, organizationId, ACTOR);
      const after = await yearEnd.readiness(fiscalYearId, organizationId);
      expect(after.canClose).toBe(false);
      expect(after.fiscalYear.status).toBe('CLOSED');
      expect(after.fiscalYear.closingJournalEntryId).toBeTruthy();
    }));

  it('opens the next fiscal year with its periods, so January can be posted', () =>
    db.asTenant(organizationId, async () => {
      await closing.closePeriod(januaryId, organizationId, ACTOR);
      await closing.closePeriod(februaryId, organizationId, ACTOR);
      await yearEnd.closeFiscalYear({ fiscalYearId }, organizationId, ACTOR);

      // The fixture's year is two months long, so the next one is too: March and April.
      const next = await db.uow.getRepository(FiscalYear).findOneByOrFail({
        organizationId,
        startDate: '2026-03-01' as unknown as Date,
      });
      expect(next.status).toBe(FiscalYearStatus.OPEN);
      const periods = await db.uow.getRepository(AccountingPeriod).find({
        where: { organizationId },
        order: { startDate: 'ASC' },
      });
      expect(periods.map((p) => [String(p.startDate).slice(0, 10), p.status])).toEqual([
        ['2026-01-01', PeriodStatus.CLOSED],
        ['2026-02-01', PeriodStatus.CLOSED],
        ['2026-03-01', PeriodStatus.OPEN],
        ['2026-04-01', PeriodStatus.OPEN],
      ]);
    }));

  it('still reports the closed year’s income statement after the annual close', () =>
    db.asTenant(organizationId, async () => {
      await post('2026-01-10', 'Venta', [
        { accountId: account['cash'], debit: 20_000 },
        { accountId: account['revenue'], credit: 20_000 },
      ]);
      await closing.closePeriod(januaryId, organizationId, ACTOR);
      await closing.closePeriod(februaryId, organizationId, ACTOR);
      await yearEnd.closeFiscalYear({ fiscalYearId }, organizationId, ACTOR);

      const statement = await reporting.getIncomeStatement(
        organizationId,
        '2026-01-01',
        '2026-02-28',
      );
      expect(statement.revenue.total).toBe(20_000);
      expect(statement.netIncome).toBe(20_000);
    }));

  it('keeps the balance sheet balanced through both closes', () =>
    db.asTenant(organizationId, async () => {
      await post('2026-01-10', 'Venta', [
        { accountId: account['cash'], debit: 20_000 },
        { accountId: account['revenue'], credit: 20_000 },
      ]);
      await closing.closePeriod(januaryId, organizationId, ACTOR);
      await closing.closePeriod(februaryId, organizationId, ACTOR);
      await yearEnd.closeFiscalYear({ fiscalYearId }, organizationId, ACTOR);

      const sheet = await reporting.getBalanceSheet(organizationId, '2026-02-28');
      expect(sheet.isBalanced).toBe(true);
      expect(sheet.assets.total).toBe(20_000);
      expect(sheet.equity.total).toBe(20_000);
      // Everything is in retained earnings now, nothing is left unclosed.
      expect(sheet.equity.unclosedResult).toBe(0);
    }));

  it('reopens a closed year’s last period and reverses the annual closing entry', () =>
    db.asTenant(organizationId, async () => {
      await post('2026-01-10', 'Venta', [
        { accountId: account['cash'], debit: 20_000 },
        { accountId: account['revenue'], credit: 20_000 },
      ]);
      await closing.closePeriod(januaryId, organizationId, ACTOR);
      await closing.closePeriod(februaryId, organizationId, ACTOR);
      await yearEnd.closeFiscalYear({ fiscalYearId }, organizationId, ACTOR);

      await yearEnd.reopenFiscalYear(
        { fiscalYearId, reason: 'Ajuste de auditoría posterior al cierre.' },
        organizationId,
        ACTOR,
      );

      const retained = await balances.balanceOf(account['retained'], {
        organizationId,
        ledgerId,
        asOf: '2026-02-28',
      });
      expect(retained).toBe(0);

      const revenue = await balances.balanceOf(account['revenue'], {
        organizationId,
        ledgerId,
        asOf: '2026-02-28',
      });
      expect(revenue).toBe(-20_000);
    }));

  it('revalues an open foreign-currency position at the closing rate, once (FINB-01)', () =>
    db.asTenant(organizationId, async () => {
      // A foreign-currency balance on a monetary account, booked at 58 and restated at 60 on 31 January.
      await db.uow.getRepository(AccountDefaults).update({ organizationId }, { defaultCashId: account['cash'] });
      await entries.create(
        {
          date: '2026-01-10',
          description: 'Cobro en divisa',
          journalId: generalJournalId,
          lines: [
            { accountId: account['cash'], debit: 5_800, credit: 0, currencyCode: RATED, foreignCurrencyDebit: 100, foreignCurrencyCredit: 0, exchangeRate: 58 },
            { accountId: account['revenue'], debit: 0, credit: 5_800 },
          ],
        } as CreateJournalEntryDto,
        organizationId,
        // Posted the way collections posts it: a system posting whose rate the module resolved. A
        // person typing this line by hand is held to the day's published quote (FIN-JE-01).
        { ...ctx, systemReason: 'Cobro en divisa' },
      );
      await publishClosingRate();

      const [first] = await revaluation.run('2026-01-31', organizationId);
      expect(first).toMatchObject({ positions: 1, adjusted: 1 });
      expect(await balances.balanceOf(account['cash'], { organizationId, ledgerId, asOf: '2026-01-31' })).toBe(6_000);
      expect(await balances.balanceOf(account['forex'], { organizationId, ledgerId, asOf: '2026-01-31' })).toBe(-200); // a gain

      // Running it again restates nothing: the adjustment moved the carrying amount of that currency.
      const [second] = await revaluation.run('2026-01-31', organizationId);
      expect(second).toMatchObject({ positions: 1, adjusted: 0 });
    }));

  it('stops instead of skipping when a currency to revalue has no closing rate (FINB-01)', () =>
    db.asTenant(organizationId, async () => {
      await db.uow.getRepository(AccountDefaults).update({ organizationId }, { defaultCashId: account['cash'] });
      await entries.create(
        {
          date: '2026-02-10',
          description: 'Cobro en divisa',
          journalId: generalJournalId,
          lines: [
            { accountId: account['cash'], debit: 650, credit: 0, currencyCode: UNRATED, foreignCurrencyDebit: 10, foreignCurrencyCredit: 0, exchangeRate: 65 },
            { accountId: account['revenue'], debit: 0, credit: 650 },
          ],
        } as CreateJournalEntryDto,
        organizationId,
        // Posted the way collections posts it: a system posting whose rate the module resolved. A
        // person typing this line by hand is held to the day's published quote (FIN-JE-01).
        { ...ctx, systemReason: 'Cobro en divisa' },
      );
      await expect(revaluation.run('2026-02-28', organizationId)).rejects.toMatchObject({
        messageKey: 'accounting.revaluation.closing_rate_missing',
      });
    }));

  /**
   * Only money is restated (FIN-AC-03, IAS 21.23).
   *
   * The revaluation decided which accounts were monetary from the settings' roles, the bank
   * accounts posting to an account and a flag that nothing set — and restated customer advances,
   * which an advance settled by delivering goods is not (IFRIC 22). The chart states it now, per
   * account, and the close reads only that.
   */
  describe('what the period-end revaluation restates (FIN-AC-03)', () => {
    /** One day's foreign-currency movements: cash in, a prepayment, a customer's advance, all at 58. */
    const postDollars = async () => {
      await entries.create(
        {
          date: '2026-01-12',
          description: 'Movimientos en divisa',
          journalId: generalJournalId,
          lines: [
            { accountId: account['cash'], debit: 5_800, credit: 0, currencyCode: RATED, foreignCurrencyDebit: 100, foreignCurrencyCredit: 0, exchangeRate: 58 },
            { accountId: account['prepaid'], debit: 2_900, credit: 0, currencyCode: RATED, foreignCurrencyDebit: 50, foreignCurrencyCredit: 0, exchangeRate: 58 },
            { accountId: account['advances'], debit: 0, credit: 4_640, currencyCode: RATED, foreignCurrencyDebit: 0, foreignCurrencyCredit: 80, exchangeRate: 58 },
            { accountId: account['revenue'], debit: 0, credit: 4_060 },
          ],
        } as CreateJournalEntryDto,
        organizationId,
        { ...ctx, systemReason: 'Movimientos en divisa' },
      );
      await publishClosingRate();
    };
    const balance = (key: string) => balances.balanceOf(account[key], { organizationId, ledgerId, asOf: '2026-01-31' });

    it('restates the cash, and leaves the prepayment and the advance at the rate of their day', () =>
      db.asTenant(organizationId, async () => {
        await postDollars();

        const [result] = await revaluation.run('2026-01-31', organizationId);

        expect(result).toMatchObject({ positions: 1, adjusted: 1 });
        expect(await balance('cash')).toBe(6_000);
        expect(await balance('prepaid')).toBe(2_900);
        expect(await balance('advances')).toBe(-4_640);
      }));

    it('posts the unrealised difference apart from the realised one when the company has the account', () =>
      db.asTenant(organizationId, async () => {
        await db.uow
          .getRepository(AccountDefaults)
          .update({ organizationId }, { defaultUnrealizedForexGainLossAccountId: account['unrealized'] });
        await postDollars();

        await revaluation.run('2026-01-31', organizationId);

        expect(await balance('unrealized')).toBe(-200);
        expect(await balance('forex')).toBe(0);
      }));

    it('a company without one posts it to its exchange-difference account, as before the two were separated', () =>
      db.asTenant(organizationId, async () => {
        await postDollars();
        await revaluation.run('2026-01-31', organizationId);
        expect(await balance('forex')).toBe(-200);
        expect(await balance('unrealized')).toBe(0);
      }));

    it('tells the close, before it runs, what it will restate and what it leaves for review', () =>
      db.asTenant(organizationId, async () => {
        await postDollars();

        await expect(revaluation.outlook('2026-01-31', organizationId)).resolves.toEqual({
          positions: 1,
          currencies: [RATED],
          missingRates: [],
          historical: [
            { code: '1401', currency: RATED },
            { code: '2301', currency: RATED },
          ],
        });

        const items = await checklist.getChecklist(januaryId, organizationId);
        expect(items.find((item) => item.id === 'currency-revaluation')).toMatchObject({
          descriptionKey: 'accounting.checklist.items.revaluation_ready',
          params: { count: 1, currencies: RATED, missing: '' },
          isCompleted: true,
        });
        // For the accountant to confirm that neither is money; nothing here stops the close.
        expect(items.find((item) => item.id === 'historical-fx-balances')).toMatchObject({
          descriptionKey: 'accounting.checklist.items.historical_fx_balances',
          params: { count: 2, accounts: `1401 (${RATED}), 2301 (${RATED})` },
          isCompleted: true,
          noteKey: 'accounting.checklist.historical_fx_note',
        });
      }));

    it('names the currency the close cannot restate, and where to enter its rate', () =>
      db.asTenant(organizationId, async () => {
        await entries.create(
          {
            date: '2026-01-14',
            description: 'Cobro en divisa',
            journalId: generalJournalId,
            lines: [
              { accountId: account['cash'], debit: 650, credit: 0, currencyCode: UNRATED, foreignCurrencyDebit: 10, foreignCurrencyCredit: 0, exchangeRate: 65 },
              { accountId: account['revenue'], debit: 0, credit: 650 },
            ],
          } as CreateJournalEntryDto,
          organizationId,
          { ...ctx, systemReason: 'Cobro en divisa' },
        );

        const items = await checklist.getChecklist(januaryId, organizationId);
        expect(items.find((item) => item.id === 'currency-revaluation')).toMatchObject({
          descriptionKey: 'accounting.checklist.items.revaluation_rates_missing',
          params: { missing: UNRATED },
          isCompleted: false,
          resolutionLink: '/masters/currencies/exchange-rates',
        });
        expect(items.some((item) => item.id === 'historical-fx-balances')).toBe(false);
      }));

    it('with no foreign-currency balance there is nothing to restate, and the line says so', () =>
      db.asTenant(organizationId, async () => {
        const items = await checklist.getChecklist(januaryId, organizationId);
        expect(items.find((item) => item.id === 'currency-revaluation')).toMatchObject({
          descriptionKey: 'accounting.checklist.items.revaluation_nothing',
          isCompleted: true,
        });
      }));
  });

  /**
   * A period that has not ended is not ready to close (FIN-AC-02).
   *
   * There was no check: «Noviembre 2026» closed on the 7th of November, and December closed
   * before it began. A month closed early refuses every posting in the rest of it — each sale,
   * payment and payroll entry — and nothing said so.
   */
  it('refuses to close a period that has not ended, and closes it when asked explicitly', () =>
    db.asTenant(organizationId, async () => {
      // A period whose end is in the future, in this tenant's own calendar.
      const [future] = await db.uow.getRepository(AccountingPeriod).save([
        {
          organizationId,
          name: 'Período por venir',
          startDate: '2099-01-01' as unknown as Date,
          endDate: '2099-01-31' as unknown as Date,
          status: PeriodStatus.OPEN,
        },
      ]);

      await expect(closing.closePeriod(future.id, organizationId, ACTOR)).rejects.toMatchObject({
        messageKey: 'accounting.period_has_not_ended_yet',
      });

      // The reason to do it anyway exists — a company that stops trading mid month — so it is a
      // door, said out loud by whoever walks through it. Periods still close in order, so the ones
      // before it close first: the new rule is one more condition, not a way round the others.
      await closing.closePeriod(januaryId, organizationId, ACTOR);
      await closing.closePeriod(februaryId, organizationId, ACTOR);
      await expect(
        closing.closePeriod(future.id, organizationId, ACTOR, { closeBeforeItEnds: true }),
      ).resolves.toMatchObject({ status: PeriodStatus.CLOSED });
    }));

  /**
   * The last day of a period is part of it, until midnight in the tenant's calendar. The close
   * held that rule by hand while the month's depreciation got it wrong; both ask `periodHasEnded`
   * now, and this pins the close at the boundary. Santo Domingo is UTC−4 all year.
   */
  it('keeps a period open through its last day, until midnight in the tenant\'s calendar', () =>
    db.asTenant(organizationId, async () => {
      // 11:00 of the 28th of February: January is over, February's last day is running.
      await atInstant('2026-02-28T15:00:00Z', async () => {
        await closing.closePeriod(januaryId, organizationId, ACTOR);
        await expect(closing.closePeriod(februaryId, organizationId, ACTOR)).rejects.toMatchObject({
          messageKey: 'accounting.period_has_not_ended_yet',
          params: { name: 'Febrero 2026', endDate: '2026-02-28' },
        });
      });

      // 23:59 of the 28th in Santo Domingo, already the 1st of March in UTC: still February.
      await atInstant('2026-03-01T03:59:00Z', async () => {
        await expect(closing.closePeriod(februaryId, organizationId, ACTOR)).rejects.toMatchObject({
          messageKey: 'accounting.period_has_not_ended_yet',
        });
      });

      // Midnight of the 1st of March there: February has ended, and it closes.
      await atInstant('2026-03-01T04:00:00Z', async () => {
        await expect(closing.closePeriod(februaryId, organizationId, ACTOR)).resolves.toMatchObject({ status: PeriodStatus.CLOSED });
      });
    }));

  it('refuses to close a period twice', () =>
    db.asTenant(organizationId, async () => {
      await closing.closePeriod(januaryId, organizationId, ACTOR);
      await expect(closing.closePeriod(januaryId, organizationId, ACTOR)).rejects.toThrow();
    }));

  it('refuses to post into the period once it is closed', () =>
    db.asTenant(organizationId, async () => {
      await closing.closePeriod(januaryId, organizationId, ACTOR);
      await expect(
        post('2026-01-15', 'Tarde', [
          { accountId: account['cash'], debit: 100 },
          { accountId: account['revenue'], credit: 100 },
        ]),
      ).rejects.toThrow();
    }));

  it('keeps a draft out of the closed period’s books', () =>
    db.asTenant(organizationId, async () => {
      const draft = await db.uow.getRepository(JournalEntry).count({
        where: { organizationId, status: JournalEntryStatus.DRAFT },
      });
      expect(draft).toBe(0);
    }));
});
