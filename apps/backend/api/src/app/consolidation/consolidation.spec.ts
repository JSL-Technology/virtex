import { AccountDefaults } from '../chart-of-accounts/entities/account-defaults.entity';
import { setCompanySettings } from '../common/database/testing/company-settings';
import { numberSeriesFor } from '../shared/number-series/number-series.testing';
import { OrgSettingsService } from '../organizations/services/org-settings.service';
import { OrganizationSettings } from '../organizations/entities/organization-settings.entity';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Organization } from '../organizations/entities/organization.entity';
import { OrganizationSubsidiary } from '../organizations/entities/organization-subsidiary.entity';
import { Ledger } from '../accounting/entities/ledger.entity';
import { Journal } from '../journal-entries/entities/journal.entity';
import { Account } from '../chart-of-accounts/entities/account.entity';
import {
  AccountCategory,
  AccountNature,
  AccountType,
} from '../chart-of-accounts/enums/account-enums';
import { AccountingPeriod, PeriodStatus } from '../accounting/entities/accounting-period.entity';
import { JournalEntry } from '../journal-entries/entities/journal-entry.entity';
import { JournalEntryAttachment } from '../journal-entries/entities/journal-entry-attachment.entity';
import { JournalEntriesService } from '../journal-entries/journal-entries.service';
import { JournalEntryNumberingService } from '../journal-entries/journal-entry-numbering.service';
import { CreateJournalEntryDto } from '../journal-entries/dto/create-journal-entry.dto';
import { AuditTrailService } from '../audit/audit.service';
import { ChangeAuditAdapter } from '../audit/access-audit.adapter';
import { AuditLog } from '../audit/entities/audit-log.entity';
import { AccountBalancesService } from '../chart-of-accounts/account-balances.service';
import { FinancialReportingService } from '../financial-reporting/financial-reporting.service';
import { ExchangeRate, ExchangeRateType } from '../currencies/entities/exchange-rate.entity';
import { testExchangeRateResolver } from '../currencies/exchange-rate-resolver.testing';
import { ConsolidationMap } from './entities/consolidation-map.entity';
import { ConsolidationRun } from './entities/consolidation-run.entity';
import { IntercompanyTransaction } from '../intercompany/entities/intercompany-transaction.entity';
import { ConsolidationService } from './consolidation.service';
import { roundAmount } from '../common/money';
import { I18nService } from '../i18n/i18n.service';
import { UnauthorizedException } from '@nestjs/common';
import { GroupScope } from '../shared/tenancy/group-scope';
import type { AuthenticatedUser } from '../security/principal';
import { AppRoleHarness, describeWithDb, openAppRoleHarness } from '../common/database/testing/integration-db';
import { assignTestTaxId } from '../common/database/testing/test-taxpayer';

/**
 * Consolidated statements: NIIF 10 and NIC 21.
 *
 * The group is a USD parent owning 80 % of a CLP subsidiary — the shape this product actually
 * sells into, and the shape every one of the previous implementation's four defects shows up in.
 *
 * As the application's role: each company posts in its own unit of work, and the parent asks for
 * the consolidation in its own, while the group scope reads every member in that member's. The
 * companies, their books, the group and the rates are fixtures, written by the administrator.
 */

describeWithDb('group consolidation', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let entries: JournalEntriesService;
  let consolidation: Pick<ConsolidationService, 'runConsolidation' | 'runAndRecord' | 'listRuns' | 'getRun'>;

  let parentId: string;
  let subsidiaryId: string;
  const parentAccount: Record<string, string> = {};
  const subAccount: Record<string, string> = {};
  const parentJournal = { id: '' };
  const subJournal = { id: '' };

  const ACTOR = '55555555-5555-4555-8555-555555555555';
  /** What the person holds in each member: every permission, unless a test says otherwise. */
  let principalIn: (organizationId: string) => string[] | 'not-a-member' = () => ['*'];
  /** The person consolidating, as the route hands them to the service: acting in the parent. */
  const actor = (): AuthenticatedUser => ({ id: ACTOR, organizationId: parentId, permissions: ['*'] }) as unknown as AuthenticatedUser;
  const ctx = { actorUserId: ACTOR };

  const CLOSING_RATE = 60; // CLP → USD is 1/60 at the reporting date.
  const OPENING_RATE = 50;

  beforeAll(async () => {
    db = await openAppRoleHarness();

    const audit = new AuditTrailService(db.uow.getRepository(AuditLog));
    const balances = new AccountBalancesService(db.uow);
    const reporting = new FinancialReportingService(
      db.uow,
      balances,
      // El SERVICIO real, no un doble: los informes leen de él la moneda funcional del inquilino,
      // y un doble devolvería la que la prueba quisiera en vez de la que el inquilino tiene.
      // Este tercer argumento llegó con la separación modular de septiembre y el spec se quedó
      // llamando con dos, así que dejó de compilar y no se ha ejecutado desde entonces.
      new OrgSettingsService(db.uow.getRepository(OrganizationSettings)),
    );
    const resolver = testExchangeRateResolver(db.uow);

    entries = new JournalEntriesService(
      db.uow.getRepository(JournalEntry),
      db.uow.getRepository(JournalEntryAttachment),
      db.uow,
      {} as never,
      {} as never,
      { startApprovalProcess: jest.fn().mockResolvedValue(null), announcePending: jest.fn() } as never,
      new EventEmitter2(),
      { enforceLimit: jest.fn().mockResolvedValue(undefined) } as never,
      new JournalEntryNumberingService(numberSeriesFor(db.uow)),
      new ChangeAuditAdapter(audit),
      testExchangeRateResolver(db.uow),
    );

    const service = new ConsolidationService(
      db.uow.getRepository(Organization),
      db.uow.getRepository(ConsolidationMap),
      db.uow.getRepository(AccountDefaults),
      db.uow.getRepository(IntercompanyTransaction),
      resolver,
      reporting,
      db.uow,
      new I18nService(),
      db.uow.getRepository(ConsolidationRun),
      // Each member read in its own context. The person resolves in every member with what
      // `principalIn` says, so a test can take an access or a permission away.
      new GroupScope(
        db.app,
        {
          resolveForOrganization: async (actor: AuthenticatedUser, organizationId: string) => {
            const rule = principalIn(organizationId);
            if (rule === 'not-a-member') throw new UnauthorizedException({ code: 'AUTH_INVALID_CREDENTIALS' });
            return { ...actor, organizationId, permissions: rule };
          },
        } as never,
        // The tenants as the database placed them: the directory, read where it lives.
        {
          tenantsOf: async (ids: readonly string[]) => {
            const rows: Array<{ id: string; tenant_id: string }> = await db.uow.query(
              `SELECT "id", "tenant_id" FROM "organizations" WHERE "id" = ANY($1::uuid[])`,
              [[...ids]],
            );
            return new Map(rows.map((row) => [row.id, row.tenant_id]));
          },
        },
      ),
    );
    consolidation = {
      runConsolidation: (parent, ...rest) => db.asTenant(parent, () => service.runConsolidation(parent, ...rest)),
      runAndRecord: (parent, ...rest) => db.asTenant(parent, () => service.runAndRecord(parent, ...rest)),
      listRuns: (parent, ...rest) => db.asTenant(parent, () => service.listRuns(parent, ...rest)),
      getRun: (parent, ...rest) => db.asTenant(parent, () => service.getRun(parent, ...rest)),
    };
  });

  afterAll(async () => {
    await db?.close();
  });

  /** One tenant with a ledger, a journal, a chart and an open year. */
  async function makeOrganization(
    name: string,
    currency: string,
    accounts: Record<string, string>,
    journalRef: { id: string },
    /** A company of that one's group: created in its tenant, as `createSubsidiary` does. */
    groupOf?: string,
  ): Promise<string> {
    const [placement] = groupOf
      ? await db.admin.query<Array<{ tenant_id: string }>>(`SELECT "tenant_id" FROM "organizations" WHERE "id" = $1`, [groupOf])
      : [];
    const org = await db.admin.getRepository(Organization).save(
      db.admin.getRepository(Organization).create({
        country: 'DO',
        legalName: `${name} ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timezone: 'America/Santo_Domingo',
        ...(placement ? { tenantId: placement.tenant_id } : {}),
      }),
    );

    await db.admin.getRepository(Ledger).save(
      db.admin.getRepository(Ledger).create({
        organizationId: org.id,
        name: 'Libro principal',
        currency,
        isDefault: true,
        isActive: true,
      }),
    );

    const journal = await db.admin.getRepository(Journal).save({
      organizationId: org.id,
      code: 'GENERAL',
      name: 'Diario general',
      type: 'GENERAL' as const,
    });
    journalRef.id = journal.id;

    const make = async (
      key: string,
      code: string,
      label: string,
      type: AccountType,
      category: AccountCategory,
      nature: AccountNature,
    ) => {
      const saved = await db.admin.getRepository(Account).save(
        db.admin.getRepository(Account).create({
          organizationId: org.id,
          code,
          name: { es: label },
          type,
          category,
          nature,
          isPostable: true,
          isActive: true,
        }),
      );
      accounts[key] = saved.id;
    };

    await make('cash', '1101', 'Efectivo', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT);
    await make('receivable', '1201', 'Cuentas por cobrar', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT);
    await make('investment', '1601', 'Inversión en subsidiaria', AccountType.ASSET, AccountCategory.NON_CURRENT_ASSET, AccountNature.DEBIT);
    await make('payable', '2101', 'Cuentas por pagar', AccountType.LIABILITY, AccountCategory.CURRENT_LIABILITY, AccountNature.CREDIT);
    await make('capital', '3101', 'Capital social', AccountType.EQUITY, AccountCategory.OWNERS_EQUITY, AccountNature.CREDIT);
    await make('revenue', '4101', 'Ingresos', AccountType.REVENUE, AccountCategory.OPERATING_REVENUE, AccountNature.CREDIT);
    await make('expense', '5101', 'Gastos', AccountType.EXPENSE, AccountCategory.OPERATING_EXPENSE, AccountNature.DEBIT);
    await make('finance', '5701', 'Gastos financieros', AccountType.EXPENSE, AccountCategory.NON_OPERATING_EXPENSE, AccountNature.DEBIT);

    await setCompanySettings(db.admin, org.id, {
        baseCurrency: currency,
        exchangeRateType: ExchangeRateType.OFFICIAL,
      });

    await db.admin.getRepository(AccountingPeriod).save([
      {
        organizationId: org.id,
        name: 'Ejercicio 2026',
        startDate: '2026-01-01' as unknown as Date,
        endDate: '2026-12-31' as unknown as Date,
        status: PeriodStatus.OPEN,
      },
    ]);

    return org.id;
  }

  const post = (
    organizationId: string,
    journalId: string,
    date: string,
    description: string,
    lines: { accountId: string; debit?: number; credit?: number }[],
  ) =>
    db.asTenant(organizationId, () =>
      entries.create(
        {
          date,
          description,
          journalId,
          lines: lines.map((line) => ({
            accountId: line.accountId,
            debit: line.debit ?? 0,
            credit: line.credit ?? 0,
          })),
        } as CreateJournalEntryDto,
        organizationId,
        ctx,
      ),
    );

  beforeEach(async () => {
    // Only this suite's pair. `exchange_rates` is global by design — a rate is a fact about the
    // market, not about a tenant — so clearing it would delete the rates the payables, receipts and
    // treasury suites publish while they run beside this one.
    await db.admin
      .getRepository(ExchangeRate)
      .createQueryBuilder()
      .delete()
      .where('"fromCurrency" = :from AND "toCurrency" = :to', { from: 'USD', to: 'CLP' })
      .execute();
    // CLP → USD across the year. The subsidiary keeps its books in CLP; the group presents in USD.
    await db.admin.getRepository(ExchangeRate).save([
      { fromCurrency: 'USD', toCurrency: 'CLP', rate: OPENING_RATE, date: '2026-01-31' as unknown as Date, rateType: ExchangeRateType.OFFICIAL, source: 'TEST', recordedByUserId: null },
      { fromCurrency: 'USD', toCurrency: 'CLP', rate: CLOSING_RATE, date: '2026-12-31' as unknown as Date, rateType: ExchangeRateType.OFFICIAL, source: 'TEST', recordedByUserId: null },
    ]);

    parentId = await makeOrganization('Matriz', 'USD', parentAccount, parentJournal);
    subsidiaryId = await makeOrganization('Subsidiaria', 'CLP', subAccount, subJournal, parentId);

    await db.admin.getRepository(OrganizationSubsidiary).save({
      parentOrganizationId: parentId,
      subsidiaryOrganizationId: subsidiaryId,
      ownership: 80,
      acquisitionDate: '2026-01-31',
      acquisitionCost: null,
      investmentAccountId: parentAccount['investment'],
    });
  });

  afterEach(async () => {
    const repo = db.admin.getRepository(Organization);
    if (subsidiaryId) await repo.delete({ id: subsidiaryId });
    if (parentId) await repo.delete({ id: parentId });
  });

  /** Both companies capitalised and trading. */
  async function tradeBothCompanies(): Promise<void> {
    // Parent: 10,000 USD of capital in cash, then a 4,000 sale on credit against 1,000 of costs.
    await post(parentId, parentJournal.id, '2026-01-05', 'Capital', [
      { accountId: parentAccount['cash'], debit: 10_000 },
      { accountId: parentAccount['capital'], credit: 10_000 },
    ]);
    await post(parentId, parentJournal.id, '2026-06-15', 'Venta', [
      { accountId: parentAccount['receivable'], debit: 4_000 },
      { accountId: parentAccount['revenue'], credit: 4_000 },
    ]);
    await post(parentId, parentJournal.id, '2026-06-20', 'Gasto', [
      { accountId: parentAccount['expense'], debit: 1_000 },
      { accountId: parentAccount['cash'], credit: 1_000 },
    ]);

    // Subsidiary: 600,000 CLP of capital, a 300,000 sale and 120,000 of costs.
    await post(subsidiaryId, subJournal.id, '2026-01-05', 'Capital', [
      { accountId: subAccount['cash'], debit: 600_000 },
      { accountId: subAccount['capital'], credit: 600_000 },
    ]);
    await post(subsidiaryId, subJournal.id, '2026-06-15', 'Venta', [
      { accountId: subAccount['receivable'], debit: 300_000 },
      { accountId: subAccount['revenue'], credit: 300_000 },
    ]);
    await post(subsidiaryId, subJournal.id, '2026-06-20', 'Gasto', [
      { accountId: subAccount['expense'], debit: 120_000 },
      { accountId: subAccount['cash'], credit: 120_000 },
    ]);
  }

  const run = () => consolidation.runConsolidation(parentId, '2026-12-31', '2026-01-01');

  // ───────────────────────────────────────────────────────────────────────────

  it('produces a consolidated balance sheet that balances', async () => {
    await tradeBothCompanies();
    const result = await run();

    expect(result.balanceSheet.isBalanced).toBe(true);
    expect(result.balanceSheet.outOfBalanceBy).toBe(0);
    expect(result.presentationCurrency).toBe('USD');
  });

  /**
   * NIC 21.39: assets at the closing rate, income and expenses at the average.
   *
   * Everything used to be multiplied by the closing rate, which is not a translation — it is one
   * rate applied to three things the standard translates differently.
   */
  it('translates assets at the closing rate and results at the average rate', async () => {
    await tradeBothCompanies();
    const result = await run();

    const subsidiary = result.entities.find((e) => e.role === 'SUBSIDIARY');
    expect(subsidiary).toBeDefined();
    expect(subsidiary!.functionalCurrency).toBe('CLP');

    // CLP → USD: the table stores USD → CLP, so the resolver inverts it.
    expect(subsidiary!.rates.closing).toBeCloseTo(1 / CLOSING_RATE, 8);
    expect(subsidiary!.rates.average).not.toBeCloseTo(subsidiary!.rates.closing, 8);
    expect(subsidiary!.rates.averagedOver.length).toBeGreaterThan(1);

    // Net assets in CLP: 600,000 capital + 180,000 result = 780,000.
    expect(subsidiary!.functional.equity).toBeCloseTo(780_000, 2);
    expect(subsidiary!.presented.equity).toBeCloseTo(780_000 / CLOSING_RATE, 2);
    expect(subsidiary!.presented.netIncome).toBeCloseTo(
      roundAmount(180_000 * subsidiary!.rates.average),
      0,
    );
  });

  /**
   * NIC 21.41: the difference goes to other comprehensive income.
   *
   * Translating at three different rates cannot balance without it. There was no such component,
   * so the difference was simply absorbed into whatever the figures happened to add up to.
   */
  it('recognises the exchange difference as a separate component of equity', async () => {
    await tradeBothCompanies();
    const result = await run();

    expect(result.balanceSheet.accumulatedTranslationAdjustment).not.toBe(0);

    const subsidiary = result.entities.find((e) => e.role === 'SUBSIDIARY')!;
    const equityAccounts = subsidiary.presented.equity - subsidiary.translationAdjustment;
    expect(roundAmount(equityAccounts - subsidiary.presented.netIncome)).toBeCloseTo(
      roundAmount(600_000 * subsidiary.rates.historical),
      0,
    );
  });

  /**
   * NIIF 10.22: the 20 % of the subsidiary the group does not own.
   *
   * `ownership` was read exactly once — into a log line. A group owning 80 % reported 100 % of the
   * subsidiary's equity and 100 % of its profit as its own.
   */
  it('presents the non-controlling interest in equity and in profit', async () => {
    await tradeBothCompanies();
    const result = await run();

    const subsidiary = result.entities.find((e) => e.role === 'SUBSIDIARY')!;

    expect(result.balanceSheet.nonControllingInterests).toBeCloseTo(
      roundAmount(subsidiary.presented.equity * 0.2),
      2,
    );
    expect(result.incomeStatement.attributableToNonControlling).toBeCloseTo(
      roundAmount(subsidiary.presented.netIncome * 0.2),
      2,
    );

    // The two halves of equity add back to the whole.
    expect(
      roundAmount(
        result.balanceSheet.equityAttributableToParent +
          result.balanceSheet.nonControllingInterests,
      ),
    ).toBeCloseTo(result.balanceSheet.totalEquity, 2);

    expect(
      roundAmount(
        result.incomeStatement.attributableToParent +
          result.incomeStatement.attributableToNonControlling,
      ),
    ).toBeCloseTo(result.incomeStatement.netIncome, 2);
  });

  /** A consolidated income statement at all — there was none, only a statement of position. */
  it('produces a consolidated income statement over the stated period', async () => {
    await tradeBothCompanies();
    const result = await run();

    expect(result.period).toEqual({ startDate: '2026-01-01', endDate: '2026-12-31' });
    expect(result.incomeStatement.totalRevenue).toBeGreaterThan(0);
    expect(result.incomeStatement.totalExpenses).toBeGreaterThan(0);
    expect(result.incomeStatement.netIncome).toBeCloseTo(
      roundAmount(result.incomeStatement.totalRevenue - result.incomeStatement.totalExpenses),
      2,
    );
  });

  /** A group figure has to be traceable back to the company that produced it. */
  /**
   * A finance cost is an expense of the group whatever block of the individual statement it sits in.
   *
   * The income statement stated non-operating expenses already subtracted (a negative amount), and
   * the group added them to its expenses as they came: 600 of interest REDUCED the group's expenses
   * by 600, so its profit read 1,200 too high — and the balance sheet, which does not go through
   * the income statement, still balanced and gave nothing away.
   */
  it('counts the finance costs of every member as expenses of the group', async () => {
    await tradeBothCompanies();
    await post(parentId, parentJournal.id, '2026-06-30', 'Intereses', [
      { accountId: parentAccount['finance'], debit: 600 },
      { accountId: parentAccount['cash'], credit: 600 },
    ]);
    const result = await run();

    const parent = result.entities.find((e) => e.role === 'PARENT')!;
    // 4,000 of sales, 1,000 of expenses and 600 of interest.
    expect(parent.functional.netIncome).toBe(2_400);
    expect(parent.presented.netIncome).toBe(2_400);
    expect(result.incomeStatement.expenses.find((line) => line.code === '5701')?.amount).toBe(600);
  });

  it('records which company contributed each consolidated line', async () => {
    await tradeBothCompanies();
    const result = await run();

    const cash = result.balanceSheet.assets.find((line) => line.code === '1101');
    expect(cash).toBeDefined();
    expect(cash!.contributions).toHaveLength(2);
    expect(cash!.contributions.map((c) => c.organizationId).sort()).toEqual(
      [parentId, subsidiaryId].sort(),
    );
  });

  /**
   * An unmapped subsidiary account used to be dropped with a warning, which silently removes an
   * asset from a balance sheet. It is now presented under its own code and reported.
   */
  it('presents an unmapped subsidiary account rather than dropping it', async () => {
    await tradeBothCompanies();

    await db.admin.getRepository(ConsolidationMap).save({
      parentOrganizationId: parentId,
      subsidiaryOrganizationId: subsidiaryId,
      subsidiaryAccountId: subAccount['cash'],
      parentAccountId: parentAccount['cash'],
    });

    const result = await run();

    expect(result.balanceSheet.isBalanced).toBe(true);
    // The subsidiary's receivable has no mapping, so it is reported and still consolidated.
    expect(result.warnings.some((w) => w.code === 'UNMAPPED_ACCOUNT')).toBe(true);
    expect(result.balanceSheet.assets.some((line) => line.code === '1201')).toBe(true);
  });

  it('reports the absence of an acquisition date instead of silently using the closing rate', async () => {
    await tradeBothCompanies();
    await db.admin
      .getRepository(OrganizationSubsidiary)
      .update({ parentOrganizationId: parentId, subsidiaryOrganizationId: subsidiaryId }, {
        acquisitionDate: null,
      });

    const result = await run();
    expect(result.warnings.some((w) => w.code === 'NO_ACQUISITION_DATE')).toBe(true);
  });

  it('leaves out a subsidiary whose control ended before the period', async () => {
    await tradeBothCompanies();
    await db.admin
      .getRepository(OrganizationSubsidiary)
      .update({ parentOrganizationId: parentId, subsidiaryOrganizationId: subsidiaryId }, {
        controlEndedOn: '2025-06-30',
      });

    //  The only subsidiary was sold before 2026: there is no group left to consolidate.
    await expect(run()).rejects.toThrow();
  });

  it('flags a subsidiary whose control ended inside the period', async () => {
    await tradeBothCompanies();
    await db.admin
      .getRepository(OrganizationSubsidiary)
      .update({ parentOrganizationId: parentId, subsidiaryOrganizationId: subsidiaryId }, {
        controlEndedOn: '2026-09-30',
      });

    const result = await run();
    expect(result.warnings.some((w) => w.code === 'CONTROL_ENDED_IN_PERIOD')).toBe(true);
  });

  it('refuses a period that runs backwards', async () => {
    await expect(
      consolidation.runConsolidation(parentId, '2026-01-01', '2026-12-31'),
    ).rejects.toThrow();
  });

  it('refuses to consolidate an organization with no subsidiaries', async () => {
    await expect(
      consolidation.runConsolidation(subsidiaryId, '2026-12-31', '2026-01-01'),
    ).rejects.toThrow();
  });

  // ── FINB-30/31/32 (audit 2026-11-07): eliminations that change the figures ──────────────────

  const lineAmount = (lines: { code: string; amount: number }[], code: string) => lines.find((l) => l.code === code)?.amount ?? 0;

  /**
   * The parent paid 12.000 USD on 31 Jan for 80 % of a subsidiary whose net assets were 600.000 CLP
   * (12.000 USD at 1/50). Parent's share 9.600 → goodwill 2.400 USD at the historical rate, i.e.
   * 120.000 CLP, which is 2.000 USD at the closing rate of 1/60 (NIC 21.47).
   */
  it('eliminates the investment against the equity acquired and presents goodwill at the closing rate', async () => {
    await tradeBothCompanies();
    await post(parentId, parentJournal.id, '2026-01-31', 'Adquisición', [
      { accountId: parentAccount['investment'], debit: 12_000 },
      { accountId: parentAccount['cash'], credit: 12_000 },
    ]);
    await db.admin
      .getRepository(OrganizationSubsidiary)
      .update({ parentOrganizationId: parentId, subsidiaryOrganizationId: subsidiaryId }, { acquisitionCost: 12_000 });

    const result = await run();

    expect(result.balanceSheet.isBalanced).toBe(true);
    // The investment is gone from the group's assets: it was the subsidiary itself.
    expect(lineAmount(result.balanceSheet.assets, '1601')).toBe(0);
    expect(result.balanceSheet.goodwill).toBeCloseTo(2_000, 2);
    // The subsidiary's capital is not group capital.
    const capital = result.balanceSheet.equity.find((l) => l.code === '3101');
    expect(capital?.contributions.map((c) => c.organizationId)).toEqual([parentId]);
    const elimination = result.eliminations.find((e) => e.kind === 'INVESTMENT_IN_SUBSIDIARY');
    expect(elimination?.amount).toBe(12_000);
    expect(elimination?.entries.length).toBeGreaterThanOrEqual(3);
  });

  it('a purchase below the share of net assets is a gain, not negative goodwill', async () => {
    await tradeBothCompanies();
    await post(parentId, parentJournal.id, '2026-01-31', 'Adquisición', [
      { accountId: parentAccount['investment'], debit: 9_000 },
      { accountId: parentAccount['cash'], credit: 9_000 },
    ]);
    await db.admin
      .getRepository(OrganizationSubsidiary)
      .update({ parentOrganizationId: parentId, subsidiaryOrganizationId: subsidiaryId }, { acquisitionCost: 9_000 });

    const result = await run();
    expect(result.balanceSheet.isBalanced).toBe(true);
    expect(result.balanceSheet.goodwill).toBe(0);
    // 9.600 − 9.000 = 600 in profit, since the acquisition falls in the period (NIIF 3.34).
    expect(lineAmount(result.incomeStatement.revenue, 'CONS-BPG')).toBeCloseTo(600, 2);
  });

  it('eliminates intercompany funding: the receivable and the payable, not the cash', async () => {
    await tradeBothCompanies();
    await setCompanySettings(db.admin, parentId, { defaultIntercompanyReceivableAccountId: parentAccount['receivable'] });
    await setCompanySettings(db.admin, subsidiaryId, { defaultIntercompanyPayableAccountId: subAccount['payable'] });
    const lent = await post(parentId, parentJournal.id, '2026-12-31', 'Préstamo a la subsidiaria', [
      { accountId: parentAccount['receivable'], debit: 1_000 },
      { accountId: parentAccount['cash'], credit: 1_000 },
    ]);
    const borrowed = await post(subsidiaryId, subJournal.id, '2026-12-31', 'Préstamo de la matriz', [
      { accountId: subAccount['cash'], debit: 60_000 },
      { accountId: subAccount['payable'], credit: 60_000 },
    ]);
    await db.admin.query(
      `INSERT INTO intercompany_transactions (from_organization_id, to_organization_id, amount, currency_code, description, transaction_date, status,
                                              from_account_id, to_account_id, source_journal_entry_id, destination_journal_entry_id)
       VALUES ($1, $2, 1000, 'USD', 'QA préstamo', '2026-12-31', 'COMPLETED', $3, $4, $5, $6)`,
      [parentId, subsidiaryId, parentAccount['cash'], subAccount['cash'], (lent as { id: string }).id, (borrowed as { id: string }).id],
    );

    const before = await run();
    expect(before.balanceSheet.isBalanced).toBe(true);
    // Receivables: parent 4.000 + subsidiary 300.000/60 = 5.000; the 1.000 lent is gone.
    expect(lineAmount(before.balanceSheet.assets, '1201')).toBeCloseTo(9_000, 2);
    expect(lineAmount(before.balanceSheet.liabilities, '2101')).toBeCloseTo(0, 2);
    // The cash moved inside the group and stays where it is.
    expect(lineAmount(before.balanceSheet.assets, '1101')).toBeGreaterThan(0);
    expect(before.warnings.some((w) => w.code === 'INTRAGROUP_MISMATCH')).toBe(false);
  });

  it('eliminates a sale from the parent to the subsidiary: revenue, cost and the open balances', async () => {
    await tradeBothCompanies();
    // RNCs of their own, drawn for this run (fixed ones collided with other suites' companies,
    // `UQ_organizations_tax_id_country`). Each side writes the other's with different separators: the
    // match is on the digits.
    const parentRnc = await assignTestTaxId(db.admin, parentId);
    const subsidiaryRnc = await assignTestTaxId(db.admin, subsidiaryId, {
      written: (rnc) => `${rnc.slice(0, 1)}.${rnc.slice(1, 3)}.${rnc.slice(3, 8)}-${rnc.slice(8)}`,
    });
    await setCompanySettings(db.admin, parentId, { defaultAccountsReceivableId: parentAccount['receivable'], defaultSalesRevenueId: parentAccount['revenue'] });
    await setCompanySettings(db.admin, subsidiaryId, { defaultAccountsPayableId: subAccount['payable'] });

    // Parent: a 500 USD sale, on credit, to a customer that is the subsidiary.
    await post(parentId, parentJournal.id, '2026-12-31', 'Venta a la subsidiaria', [
      { accountId: parentAccount['receivable'], debit: 500 },
      { accountId: parentAccount['revenue'], credit: 500 },
    ]);
    const [{ id: customerId }] = await db.admin.query(`INSERT INTO customers ("companyName", "taxId", organization_id) VALUES ('QA Subsidiaria', $2, $1) RETURNING id`, [parentId, subsidiaryRnc]);
    await db.admin.query(
      `INSERT INTO invoices (organization_id, "invoiceNumber", "customerName", "issueDate", "dueDate", subtotal, tax, total, balance,
                             total_in_base_currency, version, customer_id, status, exchange_rate, currency_code)
       VALUES ($1, 'QA-IG-1', 'QA Subsidiaria', '2026-12-31', '2027-01-30', 500, 0, 500, 500, 500, 1, $2, 'Pending', 1, (SELECT base_currency FROM organization_settings WHERE organization_id = $1))`,
      [parentId, customerId],
    );
    // Subsidiary: the same purchase, 30.000 CLP, on credit, from a supplier that is the parent.
    await post(subsidiaryId, subJournal.id, '2026-12-31', 'Compra a la matriz', [
      { accountId: subAccount['expense'], debit: 30_000 },
      { accountId: subAccount['payable'], credit: 30_000 },
    ]);
    const [{ id: supplierId }] = await db.admin.query(`INSERT INTO suppliers (name, "taxId", organization_id) VALUES ('QA Matriz', $2, $1) RETURNING id`, [subsidiaryId, `${parentRnc.slice(0, 3)}-${parentRnc.slice(3, 8)}-${parentRnc.slice(8)}`]);
    await db.admin.query(
      `INSERT INTO vendor_bills (organization_id, vendor_id, date, "dueDate", total, balance, status, currency_code, exchange_rate, total_in_base_currency,
                                 version, services_amount, goods_amount, tax_amount, tax_withheld, income_tax_withheld, tax_to_cost, tax_proportional,
                                 excise_amount, other_taxes, service_charge, fiscal_attributes, payment_method_code, withholding_regime_codes)
       VALUES ($1, $2, '2026-12-31', '2027-01-30', 30000, 30000, 'OPEN', 'CLP', 1, 30000, 1, 30000, 0, 0, 0, 0, 0, 0, 0, 0, 0, '{}'::jsonb, 'TRANSFER', '{}')`,
      [subsidiaryId, supplierId],
    );

    const without = await consolidation.runConsolidation(parentId, '2026-12-31', '2026-01-01');
    expect(without.balanceSheet.isBalanced).toBe(true);
    const sale = without.eliminations.find((e) => e.kind === 'INTRAGROUP_TRANSACTION');
    expect(sale?.amount).toBeCloseTo(500, 2);
    // Receivables: 4.000 + 5.000 from trading; the 500 owed by the subsidiary is gone.
    expect(lineAmount(without.balanceSheet.assets, '1201')).toBeCloseTo(9_000, 2);
    // Payables: the 30.000 CLP (500 USD at closing) owed to the parent is gone.
    expect(lineAmount(without.balanceSheet.liabilities, '2101')).toBeCloseTo(0, 2);
    // Revenue and cost both lose the 500, so the group's result does not move.
    expect(lineAmount(without.incomeStatement.revenue, '4101')).toBeCloseTo(4_000 + roundAmount(300_000 * without.entities[1].rates.average), 0);
    expect(lineAmount(without.incomeStatement.expenses, 'CONS-ICS')).toBeCloseTo(-500, 2);
  });

  it('keeps every run, with its headline figures, and lists them newest first (FINB-34)', async () => {
    await tradeBothCompanies();
    const first = await consolidation.runAndRecord(parentId, '2026-06-30', '2026-01-01', actor());
    const second = await consolidation.runAndRecord(parentId, '2026-12-31', '2026-01-01', actor());
    const runs = await consolidation.listRuns(parentId);
    expect(runs.map((r) => r.id)).toEqual([second.runId, first.runId]);
    expect(runs[0]).toMatchObject({ asOfDate: '2026-12-31', isBalanced: true, createdByUserId: ACTOR });
    const stored = await consolidation.getRun(parentId, first.runId);
    expect((stored.result as { period: unknown }).period).toEqual({ startDate: '2026-01-01', endDate: '2026-06-30' });
    await expect(consolidation.getRun(subsidiaryId, first.runId)).rejects.toMatchObject({ messageKey: 'consolidation.run_not_found' });
  });

  /**
   * A subsidiary is read for a person who may read it (PLAT-02). Being able to consolidate in the
   * parent is not a membership in its subsidiaries: someone who could not open a subsidiary's
   * balance sheet cannot have consolidation read it for them.
   */
  it('refuses a person with no access to a subsidiary, before reading its books', async () => {
    principalIn = () => 'not-a-member';
    try {
      await expect(consolidation.runConsolidation(parentId, '2026-12-31', '2026-01-01', actor())).rejects.toMatchObject({
        messageKey: 'auth.group_member_not_accessible',
      });
    } finally {
      principalIn = () => ['*'];
    }
  });

  it('refuses a person who may not read a subsidiary\'s statements there', async () => {
    principalIn = () => ['financials:consolidate'];
    try {
      await expect(consolidation.runConsolidation(parentId, '2026-12-31', '2026-01-01', actor())).rejects.toMatchObject({
        messageKey: 'auth.group_member_not_permitted',
      });
    } finally {
      principalIn = () => ['*'];
    }
  });

  it('consolidates for a person who may read every member', async () => {
    principalIn = () => ['reports:view_financial'];
    try {
      const statements = await consolidation.runConsolidation(parentId, '2026-12-31', '2026-01-01', actor());
      expect(statements.entities.map((entity) => entity.role)).toEqual(['PARENT', 'SUBSIDIARY']);
    } finally {
      principalIn = () => ['*'];
    }
  });

  /**
   * A group stays within one tenant (ADR-0005; docs/arquitectura/02 §4). A link written straight
   * into `organization_subsidiaries` to a company of another customer — which no procedure of the
   * product produces, since linking moves the company into the group's tenant — never lets
   * consolidation reach that company, for a person holding every permission and for a run with no
   * person at all.
   *
   * It used to be refused by `GroupScope.confine` once consolidation had read the link. The
   * structure now has its own policy (AUDIT-008): a link is visible only inside the tenant of its
   * two companies, so the parent never sees this one — the stranger is not a member, its books are
   * never opened, and the database says so rather than a check after the fact. `confine` still
   * refuses a member list naming another customer's company (`group-scope.spec.ts`).
   */
  it('never reaches a subsidiary that lives under another customer, with a person or without one', async () => {
    const stranger = await db.admin.getRepository(Organization).save(
      db.admin.getRepository(Organization).create({
        country: 'DO',
        legalName: `Ajena ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timezone: 'America/Santo_Domingo',
      }),
    );
    try {
      await db.admin.getRepository(OrganizationSubsidiary).save({
        parentOrganizationId: parentId,
        subsidiaryOrganizationId: stranger.id,
        ownership: 100,
        acquisitionDate: '2026-01-31',
        acquisitionCost: null,
        investmentAccountId: null,
      });
      // The parent's own context cannot see the planted link: the database answers, not the code.
      await expect(
        db.asTenant(parentId, (manager) =>
          manager.query(`SELECT count(*)::int AS n FROM organization_subsidiaries WHERE subsidiary_organization_id = $1`, [stranger.id]),
        ),
      ).resolves.toEqual([{ n: 0 }]);
      for (const who of [actor(), null]) {
        const result = await consolidation.runConsolidation(parentId, '2026-12-31', '2026-01-01', who);
        expect(result.entities.map((entity) => entity.organizationId)).not.toContain(stranger.id);
        expect(result.entities.map((entity) => entity.organizationId)).toContain(subsidiaryId);
      }
    } finally {
      await db.admin.getRepository(Organization).delete({ id: stranger.id });
    }
  });
});

describe('splitSubsidiaryEquity (worked example)', () => {
  const { splitSubsidiaryEquity } = require('./group-eliminations') as typeof import('./group-eliminations');
  const base = {
    parentShare: 0.8,
    equityAtAcquisitionFunctional: 600_000,
    equityFunctional: 780_000,
    equityPresented: 13_000, // 780.000 / 60
    historicalRate: 1 / 50,
    closingRate: 1 / 60,
    averageSinceAcquisitionRate: 1 / 55,
  };

  it('splits the equity into the parts that add back to it', () => {
    const split = splitSubsidiaryEquity({ ...base, acquisitionCost: 12_000 });
    expect(split.parentShareAtAcquisition).toBe(9_600);
    expect(split.nonControlling).toBe(2_600);
    expect(split.goodwill).toBe(2_000);
    expect(split.goodwillTranslation).toBe(-400);
    expect(split.investmentEliminated).toBe(12_000);
    expect(roundAmount(split.parentShareAtAcquisition + split.parentPostAcquisition + split.parentTranslation + split.nonControlling)).toBe(13_000);
  });

  it('assets and equity move by the same amount', () => {
    for (const acquisitionCost of [12_000, 9_000, null]) {
      const s = splitSubsidiaryEquity({ ...base, acquisitionCost });
      const assetChange = roundAmount(-s.investmentEliminated + s.goodwill);
      const equityChange = roundAmount(-s.parentShareAtAcquisition + s.goodwillTranslation + s.bargainPurchaseGain + s.uneliminatedPreAcquisition);
      expect(assetChange).toBe(equityChange);
    }
  });
});
