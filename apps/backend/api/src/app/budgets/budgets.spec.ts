import { setCompanySettings } from '../common/database/testing/company-settings';
import { numberSeriesFor } from '../shared/number-series/number-series.testing';
import { testExchangeRateResolver } from '../currencies/exchange-rate-resolver.testing';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Organization } from '../organizations/entities/organization.entity';
import { OrganizationSettings } from '../organizations/entities/organization-settings.entity';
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
import { JournalEntryLine } from '../journal-entries/entities/journal-entry-line.entity';
import { JournalEntriesService } from '../journal-entries/journal-entries.service';
import { JournalEntryNumberingService } from '../journal-entries/journal-entry-numbering.service';
import { CreateJournalEntryDto } from '../journal-entries/dto/create-journal-entry.dto';
import { AuditTrailService } from '../audit/audit.service';
import { ChangeAuditAdapter } from '../audit/access-audit.adapter';
import { AuditLog } from '../audit/entities/audit-log.entity';
import { Budget } from './entities/budget.entity';
import { BudgetLine } from './entities/budget-line.entity';
import { BudgetControlService } from './budget-control.service';
import { BudgetsService } from './budgets.service';
import { AfterCommitService } from '../shared/after-commit/after-commit.service';
import { BUDGET_EXCEEDED, type BudgetExceededEvent } from '../contracts/business-events/budget.events';
import { BudgetControlRegistry } from '../contracts/budget-control/budget-control.contract';
import {
  AppRoleHarness,
  describeWithDb,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';

/**
 * Budget control.
 *
 * The control existed and could be walked around in four separate ways, each of which turns it
 * from a limit into a suggestion.
 */
describeWithDb('budget control', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let entries: JournalEntriesService;
  let control: BudgetControlService;
  let budgets: BudgetsService;
  let afterCommit: AfterCommitService;
  let registry: BudgetControlRegistry;
  /** What budget control announces, as the notifications listener would receive it. */
  const budgetEvents = new EventEmitter2();
  const announced: BudgetExceededEvent[] = [];
  budgetEvents.on(BUDGET_EXCEEDED, (event: BudgetExceededEvent) => announced.push(event));

  let organizationId: string;
  let ledgerId: string;
  let journalId: string;
  const account: Record<string, string> = {};

  const ACTOR = '77777777-7777-4777-8777-777777777777';
  const ctx = { actorUserId: ACTOR };
  let approvalRequired = false;

  beforeAll(async () => {
    db = await openAppRoleHarness();

    // The real after-commit hook and the real contract, so a warning is published only once the
    // posting commits, and the journal reaches the control the way it does in the application.
    afterCommit = new AfterCommitService(db.app);
    afterCommit.onModuleInit();
    registry = new BudgetControlRegistry(afterCommit, budgetEvents);
    control = new BudgetControlService(
      db.uow.getRepository(Budget),
      db.uow.getRepository(JournalEntryLine),
      db.uow.getRepository(Ledger),
      registry,
    );
    control.onModuleInit();
    budgets = new BudgetsService(
      db.uow.getRepository(Budget),
      db.uow.getRepository(JournalEntryLine),
      db.uow.getRepository(Ledger),
    );

    entries = new JournalEntriesService(
      db.uow.getRepository(JournalEntry),
      db.uow.getRepository(JournalEntryAttachment),
      db.uow,
      {} as never,
      {} as never,
      {
        startApprovalProcess: jest.fn(async () =>
          approvalRequired ? { id: 'approval-request' } : null,
        ),
        announcePending: jest.fn(),
      } as never,
      new EventEmitter2(),
      { enforceLimit: jest.fn().mockResolvedValue(undefined) } as never,
      new JournalEntryNumberingService(numberSeriesFor(db.uow)),
      new ChangeAuditAdapter(new AuditTrailService(db.uow.getRepository(AuditLog))),
      testExchangeRateResolver(db.uow),
      registry,
    );
  });

  afterAll(async () => {
    if (db?.admin.isInitialized) await db?.close();
  });

  beforeEach(async () => {
    approvalRequired = false;
    announced.length = 0;
    const org = await db.admin.getRepository(Organization).save(
      db.uow.getRepository(Organization).create({
        country: 'DO',
        legalName: `Presupuesto ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timezone: 'America/Santo_Domingo',
      }),
    );
    organizationId = org.id;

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

    const journal = await db.admin.getRepository(Journal).save({
      organizationId,
      code: 'GENERAL',
      name: 'Diario general',
      type: 'GENERAL' as const,
    });
    journalId = journal.id;

    const make = async (
      key: string,
      code: string,
      label: string,
      type: AccountType,
      category: AccountCategory,
      nature: AccountNature,
    ) => {
      const row = await db.admin.getRepository(Account).save(
        db.uow.getRepository(Account).create({
          organizationId,
          code,
          name: { es: label },
          type,
          category,
          nature,
          isPostable: true,
          isActive: true,
        }),
      );
      account[key] = row.id;
    };

    await make('cash', '1101', 'Efectivo', AccountType.ASSET, AccountCategory.CURRENT_ASSET, AccountNature.DEBIT);
    await make('expense', '5101', 'Gastos de mercadeo', AccountType.EXPENSE, AccountCategory.OPERATING_EXPENSE, AccountNature.DEBIT);
    await make('revenue', '4101', 'Ingresos', AccountType.REVENUE, AccountCategory.OPERATING_REVENUE, AccountNature.CREDIT);

    await db.admin.getRepository(OrganizationSettings).save(
      db.uow.getRepository(OrganizationSettings).create({ organizationId, baseCurrency: 'DOP' }),
    );

    await db.admin.getRepository(AccountingPeriod).save({
      organizationId,
      name: 'Ejercicio 2026',
      startDate: '2026-01-01' as unknown as Date,
      endDate: '2026-12-31' as unknown as Date,
      status: PeriodStatus.OPEN,
    });
  });

  afterEach(async () => {
    await db.admin.getRepository(Organization).delete({ id: organizationId });
  });

  /** The company's budget control, as its settings screen would leave it. */
  const controlSettings = (mode: 'block' | 'warn' | 'none', toleranceBps = 0) =>
    setCompanySettings(db.admin, organizationId, { budgetControlMode: mode, budgetToleranceBps: toleranceBps });

  /** A budget for one month with one line on the marketing expense account. */
  async function budgetOf(
    period: string,
    amount: number,
    options: { accountKey?: string; dimensions?: Record<string, string> } = {},
  ): Promise<Budget> {
    const budget = await db.admin.getRepository(Budget).save(
      db.uow.getRepository(Budget).create({
        organizationId,
        name: `Presupuesto ${period}`,
        period,
      }),
    );
    await db.admin.getRepository(BudgetLine).save(
      db.uow.getRepository(BudgetLine).create({
        budgetId: budget.id,
        accountId: account[options.accountKey ?? 'expense'],
        amount,
        dimensions: options.dimensions ?? {},
      }),
    );
    return budget;
  }

  const spend = async (date: string, amount: number, options: { post?: boolean } = {}) => {
    approvalRequired = options.post === false;
    try {
      return await entries.create(
        {
          date,
          description: `Gasto ${date}`,
          journalId,
          lines: [
            { accountId: account['expense'], debit: amount, credit: 0 },
            { accountId: account['cash'], debit: 0, credit: amount },
          ],
        } as unknown as CreateJournalEntryDto,
        organizationId,
        ctx,
      );
    } finally {
      approvalRequired = false;
    }
  };

  // ───────────────────────────────────────────────────────────────────────────

  /**
   * A draft is a proposal, not spend.
   *
   * The actuals query joined the entry without filtering its status, so a draft or an annulled
   * entry consumed budget exactly like a posted one — and reversing an annulled entry did not give
   * the budget back, because the annulment and its reversal were both counted.
   */
  it('counts only posted entries as spend', () =>
    db.asTenant(organizationId, async () => {
      await budgetOf('2026-03', 1_000);
      await spend('2026-03-05', 900, { post: false });

      const check = await control.checkBudget(organizationId, account['expense'], 200, '2026-03-10');

      expect(check.actualAmount).toBe(0);
      expect(check.isExceeded).toBe(false);
    }));

  it('counts posted entries as spend', () =>
    db.asTenant(organizationId, async () => {
      await budgetOf('2026-03', 1_000);
      await spend('2026-03-05', 900);

      const check = await control.checkBudget(organizationId, account['expense'], 200, '2026-03-10');

      expect(check.actualAmount).toBe(900);
      expect(check.isExceeded).toBe(true);
      expect(check.variance).toBe(100);
    }));

  /**
   * The month a posting belongs to, in UTC.
   *
   * The key came from `transactionDate.getFullYear()`/`getMonth()` and the range from date-fns
   * `startOfMonth`/`endOfMonth`, all of which read local time. A `date` column arrives as midnight
   * UTC, so on any server west of Greenwich the first of the month resolved to the previous one:
   * the March budget was never consulted for 1 March, and the February budget was charged instead.
   */
  it('reads the first day of the month against that month, not the previous one', () =>
    db.asTenant(organizationId, async () => {
      await budgetOf('2026-02', 10);
      await budgetOf('2026-03', 1_000);

      const check = await control.checkBudget(organizationId, account['expense'], 500, '2026-03-01');

      expect(check.budgetName).toBe('Presupuesto 2026-03');
      expect(check.isExceeded).toBe(false);
    }));

  it('reads the last day of the month against that month', () =>
    db.asTenant(organizationId, async () => {
      await budgetOf('2026-03', 1_000);
      await budgetOf('2026-04', 10);

      const check = await control.checkBudget(organizationId, account['expense'], 500, '2026-03-31');

      expect(check.budgetName).toBe('Presupuesto 2026-03');
      expect(check.isExceeded).toBe(false);
    }));

  it('sums only the movements inside the budget month', () =>
    db.asTenant(organizationId, async () => {
      await budgetOf('2026-03', 1_000);
      await spend('2026-02-28', 900);
      await spend('2026-03-15', 100);
      await spend('2026-04-01', 900);

      const check = await control.checkBudget(organizationId, account['expense'], 0, '2026-03-20');
      expect(check.actualAmount).toBe(100);
    }));

  /**
   * A revenue budget is a target to reach, read in credit sense.
   *
   * `SUM(debit − credit)` is the natural sense of a debit account and the inverse of a revenue
   * account's, so a revenue budget compared a negative actual against a positive target and could
   * never register as consumed at all.
   */
  it('reads a revenue budget in its own natural sense', () =>
    db.asTenant(organizationId, async () => {
      await budgetOf('2026-03', 5_000, { accountKey: 'revenue' });

      await entries.create(
        {
          date: '2026-03-10',
          description: 'Venta',
          journalId,
          lines: [
            { accountId: account['cash'], debit: 4_000, credit: 0 },
            { accountId: account['revenue'], debit: 0, credit: 4_000 },
          ],
        } as unknown as CreateJournalEntryDto,
        organizationId,
        ctx,
      );

      const check = await control.checkBudget(organizationId, account['revenue'], 0, '2026-03-20');
      expect(check.actualAmount).toBe(4_000);
      expect(check.variance).toBe(1_000);
    }));

  /**
   * FINB-20. A revenue budget is a target. The journal consumed it «in the account's natural
   * sense», so booking more sales than budgeted answered 403 `entry_exceeds_budget_detail`: selling
   * more than planned stopped the books. It is measured, and never refused.
   */
  it('never refuses a sale for being above the revenue budget', () =>
    db.asTenant(organizationId, async () => {
      await budgetOf('2026-03', 10_000, { accountKey: 'revenue' });

      await expect(
        entries.create(
          {
            date: '2026-03-10',
            description: 'Venta por encima de lo presupuestado',
            journalId,
            lines: [
              { accountId: account['cash'], debit: 20_000, credit: 0 },
              { accountId: account['revenue'], debit: 0, credit: 20_000 },
            ],
          } as unknown as CreateJournalEntryDto,
          organizationId,
          ctx,
        ),
      ).resolves.toBeDefined();

      const check = await control.checkBudget(organizationId, account['revenue'], 5_000, '2026-03-20');
      expect(check).toMatchObject({ isExceeded: false, messageKey: 'budgets.target_not_a_limit', budgetedAmount: 10_000 });
    }));

  it('still refuses spending above an expense budget', () =>
    db.asTenant(organizationId, async () => {
      await budgetOf('2026-03', 1_000);
      const check = await control.checkBudget(organizationId, account['expense'], 1_500, '2026-03-20');
      expect(check.isExceeded).toBe(true);
    }));

  /**
   * FINB-20, the second half: the control is the company's to set — refuse, warn or only measure —
   * with a tolerance. It used to be a hard block with nothing to configure.
   */
  describe('the company decides what an over-budget posting does', () => {
    it('a tolerance lets a posting go that far past its line, and no further', () =>
      db.asTenant(organizationId, async () => {
        await controlSettings('block', 1_000); // 10 %
        await budgetOf('2026-03', 1_000);

        await expect(spend('2026-03-05', 1_050)).resolves.toBeDefined();
        await expect(spend('2026-03-10', 100)).rejects.toMatchObject({ messageKey: 'journal_entries.entry_exceeds_budget_detail' });
      }));

    it('warn posts it, and tells whoever looks after budgets once it has committed', () =>
      db.asTenant(organizationId, async () => {
        await controlSettings('warn');
        await budgetOf('2026-03', 1_000);

        await expect(spend('2026-03-05', 1_500)).resolves.toBeDefined();
        expect(announced).toEqual([
          expect.objectContaining({
            organizationId,
            period: '2026-03',
            accountId: account['expense'],
            budgeted: 1_000,
            actual: 1_500,
            amount: 1_500,
            source: 'journal',
            actorUserId: ACTOR,
          }),
        ]);
      }));

    it('warn announces nothing for a posting that rolled back', () =>
      db.asTenant(organizationId, async () => {
        await controlSettings('warn');
        await budgetOf('2026-03', 1_000);

        await expect(
          db.uow.transaction(async (manager) => {
            await registry.enforce(
              manager,
              organizationId,
              { accountId: account['expense'], amount: 5_000, date: '2026-03-05' },
              { refusalKey: 'journal_entries.entry_exceeds_budget_detail', source: 'journal', actorUserId: ACTOR },
            );
            throw new Error('the posting failed after the check');
          }),
        ).rejects.toThrow('the posting failed after the check');
        expect(announced).toEqual([]);
      }));

    it('none only measures: the posting goes through and nobody is told', () =>
      db.asTenant(organizationId, async () => {
        await controlSettings('none');
        await budgetOf('2026-03', 1_000);

        await expect(spend('2026-03-05', 9_000)).resolves.toBeDefined();
        expect(announced).toEqual([]);
        const check = await control.checkBudget(organizationId, account['expense'], 0, '2026-03-20');
        expect(check).toMatchObject({ isExceeded: false, actualAmount: 9_000, variance: -8_000 });
      }));

    it('block is what a company that never set it gets', () =>
      db.asTenant(organizationId, async () => {
        await budgetOf('2026-03', 1_000);
        await expect(spend('2026-03-05', 1_001)).rejects.toMatchObject({ messageKey: 'journal_entries.entry_exceeds_budget_detail' });
        expect(announced).toEqual([]);
      }));
  });

  /**
   * The control reaches the journal, not only accounts payable.
   *
   * `checkBudget` had exactly one caller — submitting a supplier bill — so the same expense typed
   * straight into the journal went through untouched. A limit anyone can step around by using the
   * next screen is not a limit.
   */
  it('refuses a manual journal entry that would exceed the budget', () =>
    db.asTenant(organizationId, async () => {
      await budgetOf('2026-03', 1_000);
      await spend('2026-03-05', 900);

      await expect(spend('2026-03-10', 200)).rejects.toThrow();
    }));

  it('allows a manual journal entry that fits', () =>
    db.asTenant(organizationId, async () => {
      await budgetOf('2026-03', 1_000);
      await spend('2026-03-05', 900);

      await expect(spend('2026-03-10', 100)).resolves.toBeDefined();
    }));

  /** A credit to a budgeted expense account gives budget back; it must never be refused. */
  it('does not refuse an entry that releases budget', () =>
    db.asTenant(organizationId, async () => {
      await budgetOf('2026-03', 1_000);
      await spend('2026-03-05', 1_000);

      await expect(
        entries.create(
          {
            date: '2026-03-10',
            description: 'Devolución de gasto',
            journalId,
            lines: [
              { accountId: account['cash'], debit: 300, credit: 0 },
              { accountId: account['expense'], debit: 0, credit: 300 },
            ],
          } as unknown as CreateJournalEntryDto,
          organizationId,
          ctx,
        ),
      ).resolves.toBeDefined();
    }));

  it('does not consult the budget for an account nobody budgeted', () =>
    db.asTenant(organizationId, async () => {
      await budgetOf('2026-03', 1);

      const check = await control.checkBudget(organizationId, account['cash'], 999_999, '2026-03-10');
      expect(check.isExceeded).toBe(false);
      expect(check.messageKey).toBe('budgets.account_dimensions_not_budgeted');
    }));

  it('does not consult a month with no budget', () =>
    db.asTenant(organizationId, async () => {
      const check = await control.checkBudget(
        organizationId,
        account['expense'],
        999_999,
        '2026-07-10',
      );
      expect(check.isExceeded).toBe(false);
    }));

  /** A dimensional line controls its own cost centre; the account-level line controls the rest. */
  it('prefers the dimensional line over the account-level one', () =>
    db.asTenant(organizationId, async () => {
      const budget = await budgetOf('2026-03', 5_000);
      await db.uow.getRepository(BudgetLine).save(
        db.uow.getRepository(BudgetLine).create({
          budgetId: budget.id,
          accountId: account['expense'],
          amount: 100,
          dimensions: { COST_CENTER: 'MERCADEO' },
        }),
      );

      const dimensional = await control.checkBudget(
        organizationId,
        account['expense'],
        500,
        '2026-03-10',
        { COST_CENTER: 'MERCADEO' },
      );
      const overall = await control.checkBudget(
        organizationId,
        account['expense'],
        500,
        '2026-03-10',
      );

      expect(dimensional.isExceeded).toBe(true);
      expect(dimensional.budgetedAmount).toBe(100);
      expect(overall.isExceeded).toBe(false);
      expect(overall.budgetedAmount).toBe(5_000);
    }));

  // ── The comparison report ─────────────────────────────────────────────────

  /**
   * `getBudgetVsActualReport` existed and no route reached it.
   *
   * The controller offered create, list, read, update and delete. A budget nobody can compare
   * against reality is a list of numbers.
   */
  it('compares budget against actuals over the budget month by default', () =>
    db.asTenant(organizationId, async () => {
      const budget = await budgetOf('2026-03', 1_000);
      await spend('2026-03-05', 400);
      await spend('2026-02-20', 900);

      const report = await budgets.getBudgetVsActualReport(budget.id, organizationId);

      expect(report.period).toEqual({ startDate: '2026-03-01', endDate: '2026-03-31' });
      expect(report.lines).toHaveLength(1);
      expect(report.lines[0].actualAmount).toBe(400);
      expect(report.lines[0].difference).toBe(600);
      expect(report.lines[0].consumedRatio).toBe(0.4);
      expect(report.totals).toEqual({ budgeted: 1_000, actual: 400, difference: 600 });
      expect(report.ledger?.id).toBe(ledgerId);
    }));

  it('leaves unposted entries out of the comparison too', () =>
    db.asTenant(organizationId, async () => {
      const budget = await budgetOf('2026-03', 1_000);
      await spend('2026-03-05', 400, { post: false });

      const report = await budgets.getBudgetVsActualReport(budget.id, organizationId);
      expect(report.lines[0].actualAmount).toBe(0);
    }));

  it('refuses a comparison range that runs backwards', () =>
    db.asTenant(organizationId, async () => {
      const budget = await budgetOf('2026-03', 1_000);
      await expect(
        budgets.getBudgetVsActualReport(budget.id, organizationId, {
          startDate: '2026-03-31',
          endDate: '2026-03-01',
        }),
      ).rejects.toThrow();
    }));

  // ── Integrity ──────────────────────────────────────────────────────────────

  /**
   * One budget per tenant per month.
   *
   * There was no constraint, so `findOne` returned whichever row PostgreSQL produced and the
   * control enforced an arbitrary one of two budgets — a choice that can change between two
   * identical requests.
   */
  it('refuses a second budget for the same month', () =>
    db.asTenant(organizationId, async () => {
      await budgetOf('2026-03', 1_000);
      await expect(budgetOf('2026-03', 9_000)).rejects.toThrow();
    }));

  it('refuses a period that is not a calendar month', () =>
    db.asTenant(organizationId, async () => {
      await expect(
        db.uow.getRepository(Budget).save(
          db.uow.getRepository(Budget).create({
            organizationId,
            name: 'Mal formado',
            period: '2026-3',
          }),
        ),
      ).rejects.toThrow();
    }));

  it('refuses a second line for the same account and dimensions', () =>
    db.asTenant(organizationId, async () => {
      const budget = await budgetOf('2026-03', 1_000);
      await expect(
        db.uow.getRepository(BudgetLine).save(
          db.uow.getRepository(BudgetLine).create({
            budgetId: budget.id,
            accountId: account['expense'],
            amount: 500,
            dimensions: {},
          }),
        ),
      ).rejects.toThrow();
    }));

  // ── Budgets as documents (audit H-16) ──────────────────────────────────────────────────────

  describe('as documents', () => {
    const lines = () => [{ accountId: account['expense'], amount: 1_000 }];

    it('says a month is already budgeted, instead of failing on the unique key', () =>
      db.asTenant(organizationId, async () => {
        await budgets.create({ name: 'Marzo', period: '2026-03', lines: lines() }, organizationId);
        await expect(budgets.create({ name: 'Otra', period: '2026-03', lines: lines() }, organizationId)).rejects.toMatchObject({
          messageKey: 'budgets.period_already_budgeted',
        });
      }));

    it('refuses an account of another company and the same account twice', () =>
      db.asTenant(organizationId, async () => {
        await expect(
          budgets.create({ name: 'X', period: '2026-04', lines: [{ accountId: '00000000-0000-4000-8000-0000000000aa', amount: 1 }] }, organizationId),
        ).rejects.toMatchObject({ messageKey: 'budgets.account_not_found' });
        await expect(
          budgets.create({ name: 'X', period: '2026-04', lines: [...lines(), ...lines()] }, organizationId),
        ).rejects.toMatchObject({ messageKey: 'budgets.duplicate_line' });
      }));

    it('replaces its lines as many times as it is saved', () =>
      db.asTenant(organizationId, async () => {
        const budget = await budgets.create({ name: 'Marzo', period: '2026-03', lines: lines() }, organizationId);
        await budgets.update(budget.id, { lines: [{ accountId: account['expense'], amount: 2_000 }] }, organizationId);
        const twice = await budgets.update(budget.id, { name: 'Marzo revisado', lines: [{ accountId: account['expense'], amount: 3_000 }] }, organizationId);
        expect(twice.name).toBe('Marzo revisado');
        expect(twice.lines.map((line) => Number(line.amount))).toEqual([3_000]);
      }));

    it('is laid down over other months, scaled, and lists what it adds up to', () =>
      db.asTenant(organizationId, async () => {
        const budget = await budgets.create({ name: 'Base', period: '2026-03', lines: lines() }, organizationId);
        const copies = await budgets.copy(budget.id, { periods: ['2026-04', '2026-05'], factor: 1.1 }, organizationId);
        expect(copies.map((row) => [row.period, row.total])).toEqual([
          ['2026-05', 1_100],
          ['2026-04', 1_100],
        ]);
        await expect(budgets.copy(budget.id, { periods: ['2026-04'] }, organizationId)).rejects.toMatchObject({
          messageKey: 'budgets.period_already_budgeted',
        });
        expect((await budgets.findAll(organizationId)).map((row) => row.period)).toEqual(['2026-05', '2026-04', '2026-03']);
      }));

    it('compares a run of months against what was spent in them', () =>
      db.asTenant(organizationId, async () => {
        const march = await budgets.create({ name: 'Q', period: '2026-03', lines: lines() }, organizationId);
        await budgets.copy(march.id, { periods: ['2026-04'] }, organizationId);
        await spend('2026-03-05', 400);
        await spend('2026-04-10', 900);
        await spend('2026-05-01', 5_000);

        const report = await budgets.variance(organizationId, { fromPeriod: '2026-03', toPeriod: '2026-04' });

        expect(report.period).toMatchObject({ startDate: '2026-03-01', endDate: '2026-04-30' });
        expect(report.lines).toHaveLength(1);
        expect(report.lines[0]).toMatchObject({
          budgetedAmount: 2_000,
          actualAmount: 1_300,
          difference: 700,
          consumedRatio: 0.65,
          unbudgetedActual: 0,
          months: { '2026-03': { budgeted: 1_000, actual: 400 }, '2026-04': { budgeted: 1_000, actual: 900 } },
        });
        expect(report.totals).toEqual({ budgeted: 2_000, actual: 1_300, difference: 700, unbudgetedActual: 0 });
      }));

    /**
     * FINB-21. With only November budgeted, a January–December variance set November's target
     * against eleven months of postings and reported a 1,364 % over-run. The budget is compared with
     * the months it budgets; the rest of the range is reported beside it, not hidden and not mixed in.
     */
    it('compares a budget only with the months it budgets, and shows the rest of the range apart', () =>
      db.asTenant(organizationId, async () => {
        await budgets.create({ name: 'Marzo', period: '2026-03', lines: lines() }, organizationId);
        await spend('2026-01-15', 700);
        await spend('2026-02-20', 900);
        await spend('2026-03-05', 400);

        const report = await budgets.variance(organizationId, { fromPeriod: '2026-01', toPeriod: '2026-12' });

        expect(report.lines[0]).toMatchObject({
          budgetedAmount: 1_000,
          actualAmount: 400,
          difference: 600,
          consumedRatio: 0.4,
          unbudgetedActual: 1_600,
          months: {
            '2026-01': { budgeted: null, actual: 700 },
            '2026-02': { budgeted: null, actual: 900 },
            '2026-03': { budgeted: 1_000, actual: 400 },
          },
        });
        expect(report.totals).toEqual({ budgeted: 1_000, actual: 400, difference: 600, unbudgetedActual: 1_600 });
      }));
  });
});
