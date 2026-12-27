import { setCompanySettings } from '../common/database/testing/company-settings';
import { numberSeriesFor } from '../shared/number-series/number-series.testing';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ExchangeRateResolver } from '../currencies/exchange-rate-resolver.service';
import { testExchangeRateResolver } from '../currencies/exchange-rate-resolver.testing';
import { Organization } from '../organizations/entities/organization.entity';
import { Ledger } from '../accounting/entities/ledger.entity';
import { Journal } from './entities/journal.entity';
import { Account } from '../chart-of-accounts/entities/account.entity';
import {
  AccountCategory,
  AccountNature,
  AccountRole,
  AccountType,
} from '../chart-of-accounts/enums/account-enums';
import {
  AccountingPeriod,
  PeriodStatus,
} from '../accounting/entities/accounting-period.entity';
import { FiscalYear, FiscalYearStatus } from '../accounting/entities/fiscal-year.entity';
import { JournalEntry, JournalEntryType } from './entities/journal-entry.entity';
import { JournalEntryAttachment } from './entities/journal-entry-attachment.entity';
import { JournalEntriesService } from './journal-entries.service';
import { JournalEntryNumberingService } from './journal-entry-numbering.service';
import { AdjustmentsService } from './adjustments.service';
import { AuditTrailService } from '../audit/audit.service';
import { ChangeAuditAdapter } from '../audit/access-audit.adapter';
import { AuditLog } from '../audit/entities/audit-log.entity';
import { AccountBalancesService } from '../chart-of-accounts/account-balances.service';
import { CreateAuditAdjustmentDto } from './dto/audit-adjustment.dto';
import { toIsoDate } from '../common/dates';
import {
  AppRoleHarness,
  describeWithDb,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';

/**
 * The correction an external audit makes to a year that has already been closed.
 *
 * ## Why there was nothing to test before
 *
 * `createAuditAdjustment` could not run. `fiscal_years.end_date` is a `date` column, which the
 * driver returns as a string whatever the entity's type says, and the service called
 * `.toISOString()` on it — a guaranteed 500 on every invocation. And the design contradicted
 * itself: the method demanded a fiscal year that was *not* open, then posted through
 * `resolvePostingPeriod`, which refused every closed period. Even without the TypeError the
 * adjustment would have been rejected every time. Nothing covered it.
 */
describeWithDb('audit adjustments to a closed year', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let adjustments: AdjustmentsService;
  let balances: AccountBalancesService;

  let organizationId: string;
  let ledgerId: string;
  let generalJournalId: string;
  let fiscalYearId: string;
  const account: Record<string, string> = {};

  const ACTOR = '55555555-5555-4555-8555-555555555555';

  beforeAll(async () => {
    db = await openAppRoleHarness();

    balances = new AccountBalancesService(db.uow);
    const entries = new JournalEntriesService(
      db.uow.getRepository(JournalEntry),
      db.uow.getRepository(JournalEntryAttachment),
      db.uow,
      {} as never,
      {} as never,
      { startApprovalProcess: jest.fn().mockResolvedValue(null), announcePending: jest.fn() } as never,
      new EventEmitter2(),
      { enforceLimit: jest.fn().mockResolvedValue(undefined) } as never,
      new JournalEntryNumberingService(numberSeriesFor(db.uow)),
      new ChangeAuditAdapter(new AuditTrailService(db.uow.getRepository(AuditLog))),
      testExchangeRateResolver(db.uow),
    );
    adjustments = new AdjustmentsService(entries, db.uow);
  });

  afterAll(async () => {
    await db?.close();
  });

  beforeEach(async () => {
    const org = await db.admin.getRepository(Organization).save(
      db.uow.getRepository(Organization).create({
        country: 'DO',
        legalName: `Ajuste ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timezone: 'America/Santo_Domingo',
      }),
    );
    organizationId = org.id;

    const ledger = await db.admin.getRepository(Ledger).save(
      db.uow.getRepository(Ledger).create({
        organizationId,
        name: 'Principal',
        currency: 'DOP',
        isDefault: true,
        isActive: true,
      }),
    );
    ledgerId = ledger.id;

    const journals = await db.admin.getRepository(Journal).save([
      { organizationId, code: 'GENERAL', name: 'Diario general', type: 'GENERAL' as const },
      { organizationId, code: 'CIERRE', name: 'Diario de cierre', type: 'GENERAL' as const },
    ]);
    generalJournalId = journals[0].id;

    const make = async (
      key: string,
      code: string,
      type: AccountType,
      category: AccountCategory,
      nature: AccountNature,
      systemRole: AccountRole | null = null,
    ) => {
      const saved = await db.admin.getRepository(Account).save(
        db.uow.getRepository(Account).create({
          organizationId,
          code,
          name: { es: code },
          type,
          category,
          nature,
          systemRole,
          isPostable: true,
          isActive: true,
        }),
      );
      account[key] = saved.id;
    };

    await make('payable', '2101', AccountType.LIABILITY, AccountCategory.CURRENT_LIABILITY, AccountNature.CREDIT, AccountRole.ACCOUNTS_PAYABLE);
    await make('prepaid', '1301', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT);
    await make('expense', '5101', AccountType.EXPENSE, AccountCategory.OPERATING_EXPENSE, AccountNature.DEBIT);
    await make('retained', '3201', AccountType.EQUITY, AccountCategory.RETAINED_EARNINGS, AccountNature.CREDIT, AccountRole.RETAINED_EARNINGS);

    await setCompanySettings(db.admin, organizationId, {
        baseCurrency: 'DOP',
        defaultRetainedEarningsAccountId: account['retained'],
      });

    // The year is closed, and so is the period the adjustment lands in. That is the situation an
    // audit adjustment exists for, and the situation in which the previous code could not run.
    await db.admin.getRepository(AccountingPeriod).save([
      { organizationId, name: 'Diciembre 2025', startDate: '2025-12-01' as unknown as Date, endDate: '2025-12-31' as unknown as Date, status: PeriodStatus.CLOSED },
    ]);
    const year = await db.admin.getRepository(FiscalYear).save(
      db.uow.getRepository(FiscalYear).create({
        organizationId,
        startDate: '2025-01-01' as unknown as Date,
        endDate: '2025-12-31' as unknown as Date,
        status: FiscalYearStatus.CLOSED,
      }),
    );
    fiscalYearId = year.id;
  });

  afterEach(async () => {
    await db.admin.getRepository(Organization).delete({ id: organizationId });
  });

  const propose = (
    lines: { accountId: string; debit?: number; credit?: number }[],
  ): Promise<JournalEntry> =>
    adjustments.createAuditAdjustment(
      {
        fiscalYearId,
        description: 'Gasto devengado no registrado',
        journalId: generalJournalId,
        lines: lines.map((line) => ({
          accountId: line.accountId,
          debit: line.debit ?? 0,
          credit: line.credit ?? 0,
        })),
      } as CreateAuditAdjustmentDto,
      organizationId,
      ACTOR,
    );

  const signedBalance = async (key: string, asOf = '2025-12-31') =>
    (await balances.balancesAsOf({ organizationId, ledgerId, asOf })).get(account[key]) ?? 0;

  it('posts into the closed year, dated its last day', () =>
    db.asTenant(organizationId, async () => {
      const entry = await propose([
        { accountId: account['expense'], debit: 25_000 },
        { accountId: account['payable'], credit: 25_000 },
      ]);

      expect(entry.entryType).toBe(JournalEntryType.AUDIT_ADJUSTMENT);
      // The fiscal year's own end date. The previous code called `.toISOString()` on the string a
      // `date` column returns and answered 500 to every request; `toIsoDate` takes either shape,
      // which is why the entry can be dated at all.
      expect(toIsoDate(entry.date)).toBe('2025-12-31');
      expect(await signedBalance('payable')).toBe(-25_000);
    }));

  it('posts into a year closed the way the year-end close leaves it: every module closed too', () =>
    db.asTenant(organizationId, async () => {
      // The year-end close closes the period AND each module's window (GL, AP, AR, inventory). The
      // ledger's own window was then checked and refused — «the GL module is closed for December» —
      // so every real proposal failed, with a 500, in the only situation the feature exists for.
      await db.uow.getRepository(AccountingPeriod).update(
        { organizationId },
        {
          status: PeriodStatus.CLOSED,
          generalLedgerStatus: PeriodStatus.CLOSED,
          accountsPayableStatus: PeriodStatus.CLOSED,
          accountsReceivableStatus: PeriodStatus.CLOSED,
          inventoryStatus: PeriodStatus.CLOSED,
        },
      );
      const entry = await propose([
        { accountId: account['expense'], debit: 1_250.5 },
        { accountId: account['payable'], credit: 1_250.5 },
      ]);
      expect(entry.entryType).toBe(JournalEntryType.AUDIT_ADJUSTMENT);
      expect(await signedBalance('payable')).toBe(-1_250.5);
    }));

  it('carries the adjustment through to retained earnings', () =>
    db.asTenant(organizationId, async () => {
      await propose([
        { accountId: account['expense'], debit: 25_000 },
        { accountId: account['payable'], credit: 25_000 },
      ]);

      // The year is closed. An expense added to it without a matching transfer would leave retained
      // earnings disagreeing with the income statement of the year it came from — the very
      // disagreement an auditor is there to remove.
      expect(await signedBalance('expense')).toBe(0);
      expect(await signedBalance('retained')).toBe(25_000); // a debit: the profit is 25,000 lower
    }));

  it('leaves retained earnings alone for a balance-sheet reclassification', () =>
    db.asTenant(organizationId, async () => {
      await propose([
        { accountId: account['prepaid'], debit: 4_000 },
        { accountId: account['payable'], credit: 4_000 },
      ]);

      expect(await signedBalance('prepaid')).toBe(4_000);
      expect(await signedBalance('retained')).toBe(0);
    }));

  it('refuses a year that is still open', () =>
    db.asTenant(organizationId, async () => {
      await db.uow
        .getRepository(FiscalYear)
        .update({ id: fiscalYearId }, { status: FiscalYearStatus.OPEN });

      await expect(
        propose([
          { accountId: account['expense'], debit: 100 },
          { accountId: account['payable'], credit: 100 },
        ]),
      ).rejects.toMatchObject({
        messageKey: 'journal_entries.audit_adjustments_can_only_applied_closed',
      });
    }));

  it('refuses an archived year', () =>
    db.asTenant(organizationId, async () => {
      await db.uow
        .getRepository(FiscalYear)
        .update({ id: fiscalYearId }, { status: FiscalYearStatus.LOCKED });

      // The exception the period control makes is for a closed year, never a locked one: archiving
      // is the statement that the year will not be touched again.
      await expect(
        propose([
          { accountId: account['expense'], debit: 100 },
          { accountId: account['payable'], credit: 100 },
        ]),
      ).rejects.toMatchObject({
        messageKey: 'journal_entries.fiscal_year_archived_cannot_changed',
      });
    }));

  it('still refuses an ordinary entry into the same closed period', () =>
    db.asTenant(organizationId, async () => {
      // The exception is for this entry type and no other. A closed period is closed.
      const entries = new JournalEntriesService(
        db.uow.getRepository(JournalEntry),
        db.uow.getRepository(JournalEntryAttachment),
        db.uow,
        {} as never,
        {} as never,
        { startApprovalProcess: jest.fn().mockResolvedValue(null), announcePending: jest.fn() } as never,
        new EventEmitter2(),
        { enforceLimit: jest.fn().mockResolvedValue(undefined) } as never,
        new JournalEntryNumberingService(numberSeriesFor(db.uow)),
        new ChangeAuditAdapter(new AuditTrailService(db.uow.getRepository(AuditLog))),
        testExchangeRateResolver(db.uow),
      );

      await expect(
        entries.create(
          {
            date: '2025-12-31',
            description: 'Un asiento cualquiera',
            journalId: generalJournalId,
            lines: [
              { accountId: account['expense'], debit: 100, credit: 0 },
              { accountId: account['payable'], debit: 0, credit: 100 },
            ],
          } as never,
          organizationId,
          { actorUserId: ACTOR },
        ),
      ).rejects.toMatchObject({
        messageKey: 'accounting.transaction_date_falls_accounting_period_name',
      });
    }));
});
