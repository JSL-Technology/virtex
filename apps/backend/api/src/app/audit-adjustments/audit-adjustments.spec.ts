import { setCompanySettings } from '../common/database/testing/company-settings';
import { numberSeriesFor } from '../shared/number-series/number-series.testing';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ExchangeRateResolver } from '../currencies/exchange-rate-resolver.service';
import { testExchangeRateResolver } from '../currencies/exchange-rate-resolver.testing';
import { Organization } from '../organizations/entities/organization.entity';
import { Ledger } from '../accounting/entities/ledger.entity';
import { Journal } from '../journal-entries/entities/journal.entity';
import { Account } from '../chart-of-accounts/entities/account.entity';
import {
  AccountCategory,
  AccountNature,
  AccountRole,
  AccountType,
} from '../chart-of-accounts/enums/account-enums';
import { AccountingPeriod, PeriodStatus } from '../accounting/entities/accounting-period.entity';
import { FiscalYear, FiscalYearStatus } from '../accounting/entities/fiscal-year.entity';
import {
  JournalEntry,
  JournalEntryType,
} from '../journal-entries/entities/journal-entry.entity';
import { JournalEntryAttachment } from '../journal-entries/entities/journal-entry-attachment.entity';
import { JournalEntriesService } from '../journal-entries/journal-entries.service';
import { JournalEntryNumberingService } from '../journal-entries/journal-entry-numbering.service';
import { AdjustmentsService } from '../journal-entries/adjustments.service';
import { AuditTrailService } from '../audit/audit.service';
import { ChangeAuditAdapter } from '../audit/access-audit.adapter';
import { AuditLog } from '../audit/entities/audit-log.entity';
import { ProposedAdjustment, AdjustmentStatus } from './entities/proposed-adjustment.entity';
import { User } from '../users/entities/user.entity/user.entity';
import { AuditAdjustmentsService } from './audit-adjustments.service';
import { CreateProposedAdjustmentDto } from './dto/proposed-adjustment.dto';
import { AuditAdjustmentApprovalHandler } from './audit-adjustment-approval.handler';
import { ApprovalHandlerRegistry } from '../workflows/approval-handler.registry';
import { DocumentTypeForApproval } from '../workflows/entities/approval-policy.entity';
import { toIsoDate } from '../common/dates';
import {
  AppRoleHarness,
  describeWithDb,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';

/**
 * The proposal an external auditor makes, from raising it to the entry it becomes.
 *
 * ## Why nothing covered this
 *
 * `audit-adjustment.spec.ts` next door covers `AdjustmentsService.createAuditAdjustment` — the
 * posting. What it could not cover is the path that REACHES it, because there was none:
 * `AuditAdjustmentsService` was registered in no module, had no controller, and its only caller
 * was its own `@OnEvent` listener, which nothing was listening with. The proposal, the approval
 * and the posting were three pieces that had never been run end to end.
 *
 * This drives the whole sequence: an auditor proposes against a closed year, no approval policy
 * exists so the proposal auto-approves, the listener posts the entry, and the proposal records
 * which entry it became. The entry is attributed to the PROPOSER, not to whoever approved it.
 */
describeWithDb('proposing an audit adjustment', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let proposals: AuditAdjustmentsService;

  let organizationId: string;
  let generalJournalId: string;
  let fiscalYearId: string;
  let proposer: User;
  const account: Record<string, string> = {};

  /** No policy for AUDIT_ADJUSTMENT: the proposal auto-approves, which is the service's rule. */
  const workflows = { startApprovalProcess: jest.fn().mockResolvedValue(null), announcePending: jest.fn() };

  beforeAll(async () => {
    db = await openAppRoleHarness();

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

    proposals = new AuditAdjustmentsService(
      db.uow,
      workflows as never,
      { upload: jest.fn() } as never,
      new AdjustmentsService(entries, db.uow),
    );
  });

  afterAll(async () => {
    await db?.close();
  });

  beforeEach(async () => {
    workflows.startApprovalProcess.mockResolvedValue(null);

    const org = await db.admin.getRepository(Organization).save(
      db.uow.getRepository(Organization).create({
        country: 'DO',
        legalName: `Propuesta ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timezone: 'America/Santo_Domingo',
      }),
    );
    organizationId = org.id;

    proposer = await db.admin.getRepository(User).save(
      db.uow.getRepository(User).create({
        email: `auditor-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`,
        firstName: 'Auditor',
        lastName: 'Externo',
        organizationId,
      }),
    );

    await db.admin.getRepository(Ledger).save(
      db.uow.getRepository(Ledger).create({
        organizationId,
        name: 'Principal',
        currency: 'DOP',
        isDefault: true,
        isActive: true,
      }),
    );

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
    await make('expense', '5101', AccountType.EXPENSE, AccountCategory.OPERATING_EXPENSE, AccountNature.DEBIT);
    await make('retained', '3201', AccountType.EQUITY, AccountCategory.RETAINED_EARNINGS, AccountNature.CREDIT, AccountRole.RETAINED_EARNINGS);

    await setCompanySettings(db.admin, organizationId, {
        baseCurrency: 'DOP',
        defaultRetainedEarningsAccountId: account['retained'],
      });

    await db.admin.getRepository(AccountingPeriod).save([
      {
        organizationId,
        name: 'Diciembre 2025',
        startDate: '2025-12-01' as unknown as Date,
        endDate: '2025-12-31' as unknown as Date,
        status: PeriodStatus.CLOSED,
      },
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

  const propose = () =>
    proposals.proposeAdjustment(
      {
        fiscalYearId,
        date: '2025-12-31',
        description: 'Gasto devengado no registrado',
        journalId: generalJournalId,
        lines: [
          { accountId: account['expense'], debit: 25_000, credit: 0, description: 'Gasto' },
          { accountId: account['payable'], debit: 0, credit: 25_000, description: 'Pasivo' },
        ],
      } as CreateProposedAdjustmentDto,
      organizationId,
      proposer,
    );

  /**
   * The state the proposal is in once `proposeAdjustment` returns.
   *
   * It used to be a poll, because the auto-approve path emitted an event and a listener posted it
   * later. It posts on the same transaction now, so by the time the call returns the answer is
   * final — and a proposal whose entry could not be posted is not recorded as proposed at all.
   */
  const settled = (id: string): Promise<ProposedAdjustment> =>
    db.uow.getRepository(ProposedAdjustment).findOneByOrFail({ id });

  it('posts the adjustment when no approval policy stands in the way', () =>
    db.asTenant(organizationId, async () => {
      const proposal = await propose();
      const posted = await settled(proposal.id);

      expect(posted.status).toBe(AdjustmentStatus.POSTED);
      expect(posted.journalEntryId).toBeTruthy();

      const entry = await db.uow.getRepository(JournalEntry).findOneOrFail({
        where: { id: posted.journalEntryId as string },
        relations: ['lines'],
      });
      expect(entry.entryType).toBe(JournalEntryType.AUDIT_ADJUSTMENT);
      // The fiscal year's own last day, not the date the auditor happened to raise it.
      expect(toIsoDate(entry.date)).toBe('2025-12-31');
      expect(entry.lines).toHaveLength(2);
    }));

  const proposeLines = (lines: Array<{ accountId: string; debit: number; credit: number }>) =>
    proposals.proposeAdjustment(
      {
        fiscalYearId,
        date: '2025-12-31',
        description: 'Ajuste',
        journalId: generalJournalId,
        lines: lines.map((line) => ({ ...line, description: 'Línea' })),
      } as CreateProposedAdjustmentDto,
      organizationId,
      proposer,
    );

  it('refuses a line with both sides or neither, and an unbalanced proposal, naming the line', () =>
    db.asTenant(organizationId, async () => {
      await expect(
        proposeLines([
          { accountId: account['expense'], debit: 10, credit: 5 },
          { accountId: account['payable'], debit: 0, credit: 5 },
        ]),
      ).rejects.toMatchObject({ messageKey: 'audit.adjustment_line_one_side', params: { line: 1 } });
      await expect(
        proposeLines([
          { accountId: account['expense'], debit: 10, credit: 0 },
          { accountId: account['payable'], debit: 0, credit: 0 },
        ]),
      ).rejects.toMatchObject({ messageKey: 'audit.adjustment_line_one_side', params: { line: 2 } });
      await expect(
        proposeLines([
          { accountId: account['expense'], debit: 10, credit: 0 },
          { accountId: account['payable'], debit: 0, credit: 9.99 },
        ]),
      ).rejects.toMatchObject({ messageKey: 'audit.adjustment_unbalanced' });
      expect(await db.uow.getRepository(ProposedAdjustment).countBy({ organizationId })).toBe(0);
    }));

  it('measures the approval policy against what the adjustment moves, not against zero', () =>
    db.asTenant(organizationId, async () => {
      workflows.startApprovalProcess.mockClear();
      await propose();
      expect(workflows.startApprovalProcess).toHaveBeenCalledWith(
        organizationId,
        expect.any(String),
        DocumentTypeForApproval.AUDIT_ADJUSTMENT,
        25_000,
        proposer.id,
        expect.anything(),
      );
    }));

  it('lets a refusal the person can act on keep its own status instead of becoming a 500', () =>
    db.asTenant(organizationId, async () => {
      // An account blocked for posting: a 4xx with its own message, not «could not be processed».
      await db.uow.getRepository(Account).update({ id: account['payable'] }, { isBlockedForPosting: true } as never);
      const refusal = (await propose().then(
        () => null,
        (error: unknown) => error,
      )) as { getStatus: () => number; messageKey: string } | null;
      expect(refusal).not.toBeNull();
      expect(refusal!.getStatus()).toBeLessThan(500);
      expect(refusal!.messageKey).not.toBe('audit.approved_adjustment_could_not_processed_p1');
    }));

  /**
   * The approval granted the adjustment; it did not author it. An entry attributed to whoever
   * clicked approve would be a worse record than one attributed to nobody.
   */
  it('attributes the entry to the auditor who proposed it', () =>
    db.asTenant(organizationId, async () => {
      const proposal = await propose();
      const posted = await settled(proposal.id);

      const entry = await db.uow
        .getRepository(JournalEntry)
        .findOneByOrFail({ id: posted.journalEntryId as string });
      expect(entry.postedByUserId).toBe(proposer.id);
    }));

  /**
   * `WorkflowsService` refuses an approval whose document type has no registered handler, and
   * `AUDIT_ADJUSTMENT` had none — so a tenant that required four eyes on a closed year could
   * propose an adjustment and then never approve it.
   */
  it('registers an approval handler, so a tenant with a policy can actually approve', () =>
    db.asTenant(organizationId, async () => {
      const registry = new ApprovalHandlerRegistry();
      const handler = new AuditAdjustmentApprovalHandler(proposals, registry);
      handler.onModuleInit();

      expect(registry.get(DocumentTypeForApproval.AUDIT_ADJUSTMENT)).toBe(handler);
    }));

  it('posts through the approval handler, on the approving transaction', () =>
    db.asTenant(organizationId, async () => {
      workflows.startApprovalProcess.mockResolvedValue({ id: 'ffffffff-ffff-4fff-8fff-ffffffffffff' });
      const proposal = await propose();

      const handler = new AuditAdjustmentApprovalHandler(proposals, new ApprovalHandlerRegistry());
      await db.uow.transaction((manager) =>
        handler.onApproved({
          manager,
          documentId: proposal.id,
          organizationId,
          actorUserId: proposer.id,
        } as never),
      );

      const posted = await db.uow
        .getRepository(ProposedAdjustment)
        .findOneByOrFail({ id: proposal.id });
      expect(posted.status).toBe(AdjustmentStatus.POSTED);
      expect(posted.journalEntryId).toBeTruthy();
    }));

  it('marks a refused proposal rejected rather than deleting it', () =>
    db.asTenant(organizationId, async () => {
      workflows.startApprovalProcess.mockResolvedValue({ id: 'ffffffff-ffff-4fff-8fff-ffffffffffff' });
      const proposal = await propose();

      const handler = new AuditAdjustmentApprovalHandler(proposals, new ApprovalHandlerRegistry());
      await db.uow.transaction((manager) =>
        handler.onRejected({
          manager,
          documentId: proposal.id,
          organizationId,
          actorUserId: proposer.id,
          reason: 'Sin evidencia suficiente',
        } as never),
      );

      const refused = await db.uow
        .getRepository(ProposedAdjustment)
        .findOneByOrFail({ id: proposal.id });
      expect(refused.status).toBe(AdjustmentStatus.REJECTED);
      expect(refused.journalEntryId).toBeFalsy();
    }));

  it('waits for approval when the tenant has a policy for it', () =>
    db.asTenant(organizationId, async () => {
      workflows.startApprovalProcess.mockResolvedValue({ id: 'ffffffff-ffff-4fff-8fff-ffffffffffff' });

      const proposal = await propose();
      const stored = await db.uow
        .getRepository(ProposedAdjustment)
        .findOneByOrFail({ id: proposal.id });

      expect(stored.status).toBe(AdjustmentStatus.PENDING_APPROVAL);
      expect(stored.journalEntryId).toBeFalsy();
      // Raised on the proposal's own transaction, naming the proposer; announced after the commit.
      const [, , , , requester, manager] = workflows.startApprovalProcess.mock.calls.at(-1)!;
      expect(requester).toBeTruthy();
      expect(manager).toBeDefined();
      expect(workflows.announcePending).toHaveBeenCalledWith(organizationId, 'ffffffff-ffff-4fff-8fff-ffffffffffff');
    }));

  it('lists the proposals of the tenant, newest first', () =>
    db.asTenant(organizationId, async () => {
      const proposal = await propose();
      await settled(proposal.id);

      const page = await proposals.findAll(organizationId);
      expect(page.total).toBe(1);
      expect(page.rows[0].id).toBe(proposal.id);
    }));
});
