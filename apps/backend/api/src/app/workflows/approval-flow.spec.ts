import { EntityManager } from 'typeorm';
import { numberSeriesFor } from '../shared/number-series/number-series.testing';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { WorkflowsService, ApprovalActor } from './workflows.service';
import { ApprovalHandlerRegistry } from './approval-handler.registry';
import { ApprovalPolicy, DocumentTypeForApproval } from './entities/approval-policy.entity';
import { ApprovalPolicyStep } from './entities/approval-policy-step.entity';
import { ApprovalRequest, ApprovalStatus } from './entities/approval-request.entity';
import { ApprovalDecision, ApprovalStepAction } from './entities/approval-step-action.entity';
import { JournalEntry, JournalEntryStatus } from '../journal-entries/entities/journal-entry.entity';
import { JournalEntryAttachment } from '../journal-entries/entities/journal-entry-attachment.entity';
import { JournalEntriesService } from '../journal-entries/journal-entries.service';
import { JournalEntryApprovalHandler } from '../journal-entries/journal-entry-approval.handler';
import { JournalEntryNumberingService } from '../journal-entries/journal-entry-numbering.service';
import { AuditTrailService } from '../audit/audit.service';
import { ChangeAuditAdapter } from '../audit/access-audit.adapter';
import { AuditLog } from '../audit/entities/audit-log.entity';
import { ExchangeRateResolver } from '../currencies/exchange-rate-resolver.service';
import { testExchangeRateResolver } from '../currencies/exchange-rate-resolver.testing';
import { AccountBalancesService } from '../chart-of-accounts/account-balances.service';
import { AppRoleHarness, describeWithDb, openAppRoleHarness } from '../common/database/testing/integration-db';
import { WorkflowActionRegistry } from '../workflow-engine/workflow-action.registry';
import { WorkflowDefinitionsService } from '../workflow-engine/workflow-definitions.service';
import { WorkflowEngineService } from '../workflow-engine/workflow-engine.service';
import { WorkflowInstancesService } from '../workflow-engine/workflow-instances.service';
import { WorkflowTasksService } from '../workflow-engine/workflow-tasks.service';
import { WorkflowDefinition, WorkflowDefinitionStatus } from '../workflow-engine/entities/workflow-definition.entity';
import { WorkflowInstance, WorkflowInstanceStatus } from '../workflow-engine/entities/workflow-instance.entity';
import { WorkflowTask, WorkflowTaskStatus } from '../workflow-engine/entities/workflow-task.entity';
import { WorkflowTransition } from '../workflow-engine/entities/workflow-transition.entity';

/**
 * The approval chain, end to end, against a real database.
 *
 * ## Why this suite exists
 *
 * The feature was completely broken and every existing test hid it. `ledger-integrity.spec.ts`,
 * `accounts-payable.spec.ts`, `treasury.spec.ts` and the rest all stub `startApprovalProcess` to
 * return `null` — "no policy applies" — because they are testing posting, not approval. So the
 * only path anyone exercised was the one that skips approval entirely, and the path that a tenant
 * with a policy actually takes had never run: `WorkflowsService.approve` marked the request
 * APPROVED and returned, while the two listeners meant to post the document waited on
 * `approval.request.approved`, an event no code emitted.
 *
 * Nothing here is stubbed. A real policy, a real request, a real decision, and the entry is looked
 * up in the ledger afterwards.
 *
 * Submitted and decided as the application's role, in the unit of work of the company whose
 * actor decides; the company, its books, roles and policy are fixtures, and the ledger is read
 * back as the administrator.
 */

const ORG = '9b000000-0000-4000-8000-000000000001';
const LEDGER = '9b000000-0000-4000-8000-000000000002';
const JOURNAL = '9b000000-0000-4000-8000-000000000003';
const CASH = '9b000000-0000-4000-8000-000000000004';
const REVENUE = '9b000000-0000-4000-8000-000000000005';
const POLICY = '9b000000-0000-4000-8000-000000000006';
const ROLE_ACCOUNTANT = '9b000000-0000-4000-8000-000000000007';
const ROLE_CFO = '9b000000-0000-4000-8000-000000000008';
const PERIOD = '9b000000-0000-4000-8000-000000000009';

const SUBMITTER = '9b000000-0000-4000-8000-00000000000a';
const ACCOUNTANT = '9b000000-0000-4000-8000-00000000000b';
const CFO = '9b000000-0000-4000-8000-00000000000c';
const OUTSIDER = '9b000000-0000-4000-8000-00000000000d';
const OTHER_ORG = '9b000000-0000-4000-8000-00000000000e';

describeWithDb('approval flow', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let workflows: WorkflowsService;
  let entries: JournalEntriesService;
  let registry: ApprovalHandlerRegistry;
  let engine: WorkflowEngineService;
  let definitions: WorkflowDefinitionsService;
  /** Nobody is told by the engine: this module announces, once its transaction has committed. */
  const notifier = { taskCreated: jest.fn(), taskClosed: jest.fn(), taskOverdue: jest.fn(), instanceFailed: jest.fn() };
  const events = new EventEmitter2();

  const actor = (userId: string, roleIds: string[], organizationId = ORG): ApprovalActor => ({
    userId,
    organizationId,
    roleIds,
  });

  const accountant = () => actor(ACCOUNTANT, [ROLE_ACCOUNTANT]);
  const cfo = () => actor(CFO, [ROLE_CFO]);

  /** Compose an entry through the real service, which routes it into the real policy. */
  const submit = (amount: number) =>
    entries.create(
      {
        date: '2026-03-10',
        description: `Asiento de ${amount}`,
        journalId: JOURNAL,
        lines: [
          { accountId: CASH, debit: amount, credit: 0 },
          { accountId: REVENUE, debit: 0, credit: amount },
        ],
      },
      ORG,
      { actorUserId: SUBMITTER },
    );

  const requestFor = async (documentId: string): Promise<ApprovalRequest> => {
    const request = await db.admin.manager.findOneOrFail(ApprovalRequest, {
      where: { organizationId: ORG, documentId },
    });
    return request;
  };

  const setPolicySteps = async (steps: { order: number; minAmount: number; roleId: string }[]) => {
    await db.admin.manager.delete(ApprovalPolicyStep, { policyId: POLICY });
    for (const step of steps) {
      await db.admin.manager.save(
        db.admin.manager.create(ApprovalPolicyStep, { ...step, policyId: POLICY }),
      );
    }
  };

  beforeAll(async () => {
    db = await openAppRoleHarness();

    for (const org of [ORG, OTHER_ORG]) {
      await db.admin.query(`DELETE FROM organizations WHERE id = $1`, [org]);
    }
    await db.admin.query(
      `INSERT INTO organizations (id, legal_name) VALUES ($1, 'Aprobaciones S.R.L.'), ($2, 'Ajena S.A.')`,
      [ORG, OTHER_ORG],
    );
    await db.admin.query(
      `INSERT INTO ledgers (id, organization_id, name, currency, is_default)
       VALUES ($1, $2, 'Principal', 'USD', true)`,
      [LEDGER, ORG],
    );
    await db.admin.query(
      `INSERT INTO journals (id, organization_id, code, name, type)
       VALUES ($1, $2, 'GEN', 'General', 'GENERAL')`,
      [JOURNAL, ORG],
    );
    await db.admin.query(
      `INSERT INTO accounts
         (id, organization_id, code, name, type, category, nature, version, "isPostable")
       VALUES
         ($1, $3, '1000', '{"es":"Caja"}', 'ASSET', 'CURRENT_ASSET', 'DEBIT', 1, true),
         ($2, $3, '4000', '{"es":"Ventas"}', 'REVENUE', 'OPERATING_REVENUE', 'CREDIT', 1, true)`,
      [CASH, REVENUE, ORG],
    );
    await db.admin.query(
      `INSERT INTO accounting_periods (id, organization_id, name, start_date, end_date, status)
       VALUES ($1, $2, 'Marzo 2026', '2026-03-01', '2026-03-31', 'OPEN')`,
      [PERIOD, ORG],
    );
    await db.admin.query(
      `INSERT INTO organization_settings (organization_id, base_currency) VALUES ($1, 'USD')`,
      [ORG],
    );

    await db.admin.manager.save(
      db.admin.manager.create(ApprovalPolicy, {
        id: POLICY,
        organizationId: ORG,
        name: 'Asientos manuales',
        documentType: DocumentTypeForApproval.JOURNAL_ENTRY,
      }),
    );

    const audit = new AuditTrailService(db.uow.getRepository(AuditLog));
    registry = new ApprovalHandlerRegistry();
    engine = new WorkflowEngineService(db.uow, new WorkflowActionRegistry(), notifier as never);
    definitions = new WorkflowDefinitionsService(
      db.uow.getRepository(WorkflowDefinition),
      db.uow.getRepository(WorkflowInstance),
      db.uow,
      new WorkflowActionRegistry(),
      {} as never,
    );
    workflows = new WorkflowsService(
      db.uow.getRepository(ApprovalPolicy),
      db.uow.getRepository(ApprovalRequest),
      registry,
      new ChangeAuditAdapter(audit),
      db.uow,
      engine,
      definitions,
      events,
    );
    entries = new JournalEntriesService(
      db.uow.getRepository(JournalEntry),
      db.uow.getRepository(JournalEntryAttachment),
      db.uow,
      {} as never,
      {} as never,
      workflows,
      new EventEmitter2(),
      { enforceLimit: jest.fn().mockResolvedValue(undefined) } as never,
      new JournalEntryNumberingService(numberSeriesFor(db.uow)),
      new ChangeAuditAdapter(audit),
      testExchangeRateResolver(db.uow),
    );
    // The real handler, registered exactly as the module does it.
    new JournalEntryApprovalHandler(entries, registry).onModuleInit();
  });

  afterAll(async () => {
    if (db?.admin.isInitialized) {
      for (const org of [ORG, OTHER_ORG]) {
        await db.admin.query(`DELETE FROM organizations WHERE id = $1`, [org]);
      }
    }
    await db?.close();
  });

  beforeEach(async () => {
    await setPolicySteps([{ order: 1, minAmount: 0, roleId: ROLE_ACCOUNTANT }]);
  });

  // ───────────────────────────────────────────────────────────────────────────

  describe('the document actually posts', () => {
    /**
     * The headline failure: this could not have passed before, at any amount, in any tenant.
     */
    it('posts the entry to the ledger when the approval is granted', () =>
      db.asTenant(ORG, async () => {
        const draft = await submit(500);
        expect(draft.status).toBe(JournalEntryStatus.PENDING_APPROVAL);
        expect(draft.entryNumber).toBeNull();

        const request = await requestFor(draft.id);
        const decided = await workflows.approve(request.id, accountant());

        expect(decided.status).toBe(ApprovalStatus.APPROVED);

        const posted = await db.admin.manager.findOneOrFail(JournalEntry, {
          where: { id: draft.id },
        });
        expect(posted.status).toBe(JournalEntryStatus.POSTED);
        expect(posted.entryNumber).toMatch(/^GEN-2026-\d{6}$/);
        expect(posted.postedByUserId).toBe(ACCOUNTANT);
        expect(posted.postedAt).toBeInstanceOf(Date);
      }));

    it('leaves the entry unposted, and rejected, when the approval is refused', () =>
      db.asTenant(ORG, async () => {
        const draft = await submit(600);
        const request = await requestFor(draft.id);

        await workflows.reject(request.id, accountant(), 'Sin soporte documental');

        const after = await db.admin.manager.findOneOrFail(JournalEntry, {
          where: { id: draft.id },
        });
        expect(after.status).toBe(JournalEntryStatus.REJECTED);
        expect(after.entryNumber).toBeNull();
        expect(after.modificationReason).toBe('Sin soporte documental');
      }));

    /**
     * The posting shares the approval's transaction, so a posting that cannot happen takes the
     * approval down with it rather than leaving a granted approval and no ledger row.
     */
    it('rolls the approval back when the posting fails', () =>
      db.asTenant(ORG, async () => {
        const draft = await submit(700);
        const request = await requestFor(draft.id);

        await db.admin.query(
          `UPDATE accounting_periods SET status = 'CLOSED', gl_status = 'CLOSED' WHERE id = $1`,
          [PERIOD],
        );
        try {
          await expect(workflows.approve(request.id, accountant())).rejects.toThrow();

          const stillPending = await db.admin.manager.findOneOrFail(ApprovalRequest, {
            where: { id: request.id },
          });
          expect(stillPending.status).toBe(ApprovalStatus.PENDING);

          const entry = await db.admin.manager.findOneOrFail(JournalEntry, {
            where: { id: draft.id },
          });
          expect(entry.status).toBe(JournalEntryStatus.PENDING_APPROVAL);
        } finally {
          await db.admin.query(
            `UPDATE accounting_periods SET status = 'OPEN', gl_status = 'OPEN' WHERE id = $1`,
            [PERIOD],
          );
        }
      }));
  });

  // ───────────────────────────────────────────────────────────────────────────

  describe('segregation of duties', () => {
    it('refuses to let the submitter approve their own request', () =>
      db.asTenant(ORG, async () => {
        const draft = await submit(800);
        const request = await requestFor(draft.id);

        await expect(
          workflows.approve(request.id, actor(SUBMITTER, [ROLE_ACCOUNTANT])),
        ).rejects.toThrow();

        const entry = await db.admin.manager.findOneOrFail(JournalEntry, {
          where: { id: draft.id },
        });
        expect(entry.status).toBe(JournalEntryStatus.PENDING_APPROVAL);
      }));

    it('records who raised the request', () =>
      db.asTenant(ORG, async () => {
        const draft = await submit(900);
        const request = await requestFor(draft.id);
        expect(request.requestedByUserId).toBe(SUBMITTER);
        expect(Number(request.amount)).toBe(900);
      }));

    it('refuses a decision from someone without the step role', () =>
      db.asTenant(ORG, async () => {
        const draft = await submit(1000);
        const request = await requestFor(draft.id);
        await expect(workflows.approve(request.id, actor(OUTSIDER, []))).rejects.toThrow();
      }));
  });

  // ───────────────────────────────────────────────────────────────────────────

  describe('tenant isolation', () => {
    /**
     * The exploit: `findOneBy({ id: requestId })` with no `organizationId`, on a route with no
     * permission. Any authenticated user of any tenant could refuse another customer's documents.
     */
    it('refuses to approve a request belonging to another tenant', () =>
      db.asTenant(ORG, async () => {
        const draft = await submit(1100);
        const request = await requestFor(draft.id);

        await expect(
          // The other tenant's actor, in their own company's request.
          db.asTenant(OTHER_ORG, () => workflows.approve(request.id, actor(ACCOUNTANT, [ROLE_ACCOUNTANT], OTHER_ORG))),
        ).rejects.toThrow();
      }));

    it('refuses to reject a request belonging to another tenant', () =>
      db.asTenant(ORG, async () => {
        const draft = await submit(1200);
        const request = await requestFor(draft.id);

        await expect(
          // The other tenant's actor, in their own company's request.
          db.asTenant(OTHER_ORG, () => workflows.reject(request.id, actor(ACCOUNTANT, [ROLE_ACCOUNTANT], OTHER_ORG), 'no')),
        ).rejects.toThrow();

        const untouched = await db.admin.manager.findOneOrFail(ApprovalRequest, {
          where: { id: request.id },
        });
        expect(untouched.status).toBe(ApprovalStatus.PENDING);
      }));

    it('announces a request only to the company that raised it', () =>
      db.asTenant(ORG, async () => {
        await setPolicySteps([{ order: 1, minAmount: 0, roleId: ROLE_ACCOUNTANT }]);
        const request = await requestFor((await submit(1300)).id);
        const heard: unknown[] = [];
        const listen = (event: { roleId?: string }) => heard.push(event.roleId);
        events.on('approval.requested', listen);
        try {
          // Named as another company, in this company's unit: the lookup is the named company's,
          // not whatever the session can see.
          await workflows.announcePending(OTHER_ORG, request.id);
          expect(heard).toEqual([]);
          await workflows.announcePending(ORG, request.id);
          expect(heard).toEqual([ROLE_ACCOUNTANT]);
        } finally {
          events.off('approval.requested', listen);
        }
      }));
  });

  // ───────────────────────────────────────────────────────────────────────────

  describe('multi-step chains', () => {
    beforeEach(async () => {
      await setPolicySteps([
        { order: 1, minAmount: 0, roleId: ROLE_ACCOUNTANT },
        { order: 2, minAmount: 5000, roleId: ROLE_CFO },
      ]);
    });

    it('escalates to the second step and posts only after the last one', () =>
      db.asTenant(ORG, async () => {
        const draft = await submit(9000);
        const request = await requestFor(draft.id);

        const afterFirst = await workflows.approve(request.id, accountant());
        expect(afterFirst.status).toBe(ApprovalStatus.PENDING);
        expect(afterFirst.currentStep).toBe(2);

        const midway = await db.admin.manager.findOneOrFail(JournalEntry, {
          where: { id: draft.id },
        });
        expect(midway.status).toBe(JournalEntryStatus.PENDING_APPROVAL);

        const afterSecond = await workflows.approve(request.id, cfo());
        expect(afterSecond.status).toBe(ApprovalStatus.APPROVED);

        const posted = await db.admin.manager.findOneOrFail(JournalEntry, {
          where: { id: draft.id },
        });
        expect(posted.status).toBe(JournalEntryStatus.POSTED);
      }));

    /** The step whose threshold is not met does not apply, so one approval is enough. */
    it('skips a step whose threshold the amount does not reach', () =>
      db.asTenant(ORG, async () => {
        const draft = await submit(1000);
        const request = await requestFor(draft.id);

        const decided = await workflows.approve(request.id, accountant());
        expect(decided.status).toBe(ApprovalStatus.APPROVED);
      }));

    /**
     * Every approver, not just the last one. The request carried a single `approvedByUserId`
     * written only on the final step, so an intermediate approval left no trace of any kind.
     */
    it('records a row per decision, with actor, step and timestamp', () =>
      db.asTenant(ORG, async () => {
        const draft = await submit(9500);
        const request = await requestFor(draft.id);

        await workflows.approve(request.id, accountant(), 'Revisado');
        await workflows.approve(request.id, cfo(), 'Autorizado');

        const history = await workflows.historyFor(request.id, ORG);
        expect(history).toHaveLength(2);
        expect(history[0]).toMatchObject({
          stepOrder: 1,
          actorUserId: ACCOUNTANT,
          decision: 'APPROVED',
          comment: 'Revisado',
        });
        expect(history[1]).toMatchObject({
          stepOrder: 2,
          actorUserId: CFO,
          decision: 'APPROVED',
          comment: 'Autorizado',
        });
      }));

    it('records the rejection with its author and reason', () =>
      db.asTenant(ORG, async () => {
        const draft = await submit(9600);
        const request = await requestFor(draft.id);

        await workflows.reject(request.id, accountant(), 'Falta cotización');

        const stored = await db.admin.manager.findOneOrFail(ApprovalRequest, {
          where: { id: request.id },
        });
        expect(stored.rejectedByUserId).toBe(ACCOUNTANT);
        expect(stored.rejectedAt).toBeInstanceOf(Date);

        const history = await workflows.historyFor(request.id, ORG);
        expect(history).toHaveLength(1);
        expect(history[0].decision).toBe('REJECTED');
      }));

    /**
     * R-24: the chain was read from the policy at every decision, so editing the policy rewrote the
     * path of the documents already waiting. Removing a step left them with nobody able to decide.
     */
    it('finishes on the chain it started on when the policy changes meanwhile', () =>
      db.asTenant(ORG, async () => {
        const draft = await submit(9100);
        const request = await requestFor(draft.id);
        await workflows.approve(request.id, accountant());

        await setPolicySteps([{ order: 1, minAmount: 0, roleId: ROLE_ACCOUNTANT }]);

        const decided = await workflows.approve(request.id, cfo());
        expect(decided.status).toBe(ApprovalStatus.APPROVED);
        const posted = await db.admin.manager.findOneOrFail(JournalEntry, { where: { id: draft.id } });
        expect(posted.status).toBe(JournalEntryStatus.POSTED);

        // The next document takes the chain as it is now: one step, no CFO.
        const later = await submit(9200);
        const single = await workflows.approve((await requestFor(later.id)).id, accountant());
        expect(single.status).toBe(ApprovalStatus.APPROVED);
      }));

    /**
     * R-24: nothing locked the request, so two approvers pressing the button together both decided
     * the same step, and both decisions were recorded. Two requests, each on its own unit of work and
     * connection, as two people deciding at once are.
     */
    it('lets only one of two simultaneous decisions through', async () => {
      const request = await db.asTenant(ORG, async () => requestFor((await submit(9300)).id));
      const other = actor('9b000000-0000-4000-8000-00000000001b', [ROLE_ACCOUNTANT]);
      // Two open connections, or the second decision spends the race opening its own.
      await Promise.all([1, 2].map(() => db.app.query('SELECT pg_sleep(0.1)')));

      const results = await Promise.allSettled([
        db.asTenant(ORG, () => workflows.approve(request.id, accountant())),
        db.asTenant(ORG, () => workflows.approve(request.id, other)),
      ]);

      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(await db.asTenant(ORG, () => workflows.historyFor(request.id, ORG))).toHaveLength(1);
    });

    it('refuses a second decision on a request already resolved', () =>
      db.asTenant(ORG, async () => {
        const draft = await submit(1300);
        const request = await requestFor(draft.id);
        await workflows.approve(request.id, accountant());
        await expect(workflows.approve(request.id, cfo())).rejects.toThrow();
      }));
  });

  // ───────────────────────────────────────────────────────────────────────────

  describe('no policy', () => {
    it('posts directly when no step applies to the amount', () =>
      db.asTenant(ORG, async () => {
        await setPolicySteps([{ order: 1, minAmount: 100000, roleId: ROLE_ACCOUNTANT }]);
        const entry = await submit(50);
        expect(entry.status).toBe(JournalEntryStatus.POSTED);
        expect(entry.entryNumber).toBeTruthy();
      }));
  });

  describe('a document type with no handler', () => {
    /**
     * Refusing the approval is the right outcome: granting one that will never take effect is how
     * the product ended up with approved documents and an empty ledger.
     */
    it('refuses the final approval rather than granting one that does nothing', () =>
      db.asTenant(ORG, async () => {
        await db.admin.manager.save(
          db.admin.manager.create(ApprovalPolicy, {
            organizationId: ORG,
            name: 'Reaperturas',
            documentType: DocumentTypeForApproval.PERIOD_REOPENING,
            steps: [{ order: 1, minAmount: 0, roleId: ROLE_ACCOUNTANT }],
          }),
        );
        const orphan = await workflows.startApprovalProcess(
          ORG,
          '9b000000-0000-4000-8000-0000000000ff',
          DocumentTypeForApproval.PERIOD_REOPENING,
          0,
          SUBMITTER,
        );
        if (!orphan) throw new Error('the policy applies to every amount');

        await expect(workflows.approve(orphan.id, accountant())).rejects.toThrow();

        const unchanged = await db.admin.manager.findOneOrFail(ApprovalRequest, {
          where: { id: orphan.id },
        });
        expect(unchanged.status).toBe(ApprovalStatus.PENDING);
      }));
  });

  /**
   * R-24: an approval is a run of the workflow engine, owned by this module. The engine's generic
   * screens ask for another permission and know nothing of the document, so they must not decide it.
   */
  describe('on the workflow engine', () => {
    const run = (request: ApprovalRequest) =>
      db.admin.getRepository(WorkflowInstance).findOneOrFail({ where: { id: request.instanceId ?? '' } });

    it('is one run per request, that ends with the decision', () =>
      db.asTenant(ORG, async () => {
        const draft = await submit(2100);
        const request = await requestFor(draft.id);
        expect(await run(request)).toMatchObject({
          status: WorkflowInstanceStatus.RUNNING,
          startedByUserId: SUBMITTER,
          subject: { type: 'journal_entry', id: draft.id },
        });

        await workflows.reject(request.id, accountant(), 'Cuenta equivocada');
        expect(await run(request)).toMatchObject({ status: WorkflowInstanceStatus.COMPLETED, result: 'rejected' });
      }));

    it('leaves no run behind when the document it is about rolls back', () =>
      db.asTenant(ORG, async () => {
        const documentId = '9b000000-0000-4000-8000-0000000000fe';
        await expect(
          db.uow.transaction(async (manager) => {
            await workflows.startApprovalProcess(ORG, documentId, DocumentTypeForApproval.JOURNAL_ENTRY, 10, SUBMITTER, manager);
            throw new Error('the document failed');
          }),
        ).rejects.toThrow('the document failed');
        expect(await db.admin.query(`SELECT 1 FROM workflow_instances WHERE subject->>'id' = $1`, [documentId])).toEqual([]);
      }));

    it('publishes a version when the policy changed, and none when it did not', () =>
      db.asTenant(ORG, async () => {
        const versions = () =>
          db.admin
            .getRepository(WorkflowDefinition)
            .find({ where: { organizationId: ORG, key: `approval-policy:${POLICY}` }, order: { version: 'ASC' } });
        await submit(2200);
        const before = await versions();
        await submit(2300);
        expect(await versions()).toHaveLength(before.length);

        await setPolicySteps([{ order: 1, minAmount: 0, roleId: ROLE_CFO }]);
        await submit(2400);
        const after = await versions();
        expect(after).toHaveLength(before.length + 1);
        expect(after.filter((version) => version.status === WorkflowDefinitionStatus.PUBLISHED)).toEqual([after.at(-1)]);
      }));

    it('is out of reach of the generic inbox, run list and designer', () =>
      db.asTenant(ORG, async () => {
        const draft = await submit(2500);
        const request = await requestFor(draft.id);
        const [task] = await engine.openTasksFor([request.instanceId ?? ''], ORG);
        const directory = { names: jest.fn().mockResolvedValue(new Map()) } as never;
        const instances = db.uow.getRepository(WorkflowInstance);
        const tasks = db.uow.getRepository(WorkflowTask);
        const allDefinitions = db.uow.getRepository(WorkflowDefinition);
        const inbox = new WorkflowTasksService(tasks, instances, allDefinitions, engine, directory);
        const runs = new WorkflowInstancesService(instances, tasks, db.uow.getRepository(WorkflowTransition), allDefinitions, definitions, engine, directory);
        const holder = { userId: ACCOUNTANT, roleIds: [ROLE_ACCOUNTANT] };

        expect(await inbox.inbox(ORG, holder)).toEqual([]);
        expect(await inbox.openApprovals(ORG)).toEqual([]);
        expect((await runs.list(ORG, {}, holder)).total).toBe(0);
        expect(await definitions.list(ORG)).toEqual([]);
        const { definitionId } = await run(request);
        await expect(definitions.get(definitionId, ORG)).rejects.toMatchObject({ messageKey: 'workflow_engine.definition_not_found' });
        await expect(inbox.complete(task.id, ORG, { outcome: 'approve' }, holder)).rejects.toMatchObject({ messageKey: 'workflow_engine.task_not_found' });
        await expect(engine.cancel(request.instanceId ?? '', ORG, ACCOUNTANT, 'no')).rejects.toMatchObject({ messageKey: 'workflow_engine.instance_not_found' });

        expect((await requestFor(draft.id)).status).toBe(ApprovalStatus.PENDING);
      }));

    it('announces each step once, and only after the decision committed', () =>
      db.asTenant(ORG, async () => {
        await setPolicySteps([
          { order: 1, minAmount: 0, roleId: ROLE_ACCOUNTANT },
          { order: 2, minAmount: 0, roleId: ROLE_CFO },
        ]);
        const heard: unknown[] = [];
        const listen = (event: { roleId?: string; decision?: string }) => heard.push(event.roleId ?? event.decision);
        events.on('approval.requested', listen);
        events.on('approval.decided', listen);
        try {
          const request = await requestFor((await submit(2600)).id);
          await workflows.approve(request.id, accountant());
          await workflows.approve(request.id, cfo());
        } finally {
          events.off('approval.requested', listen);
          events.off('approval.decided', listen);
        }
        expect(heard).toEqual([ROLE_ACCOUNTANT, ROLE_CFO, 'APPROVED']);
        expect(notifier.taskCreated).not.toHaveBeenCalled();
        expect(notifier.taskClosed).not.toHaveBeenCalled();
      }));
  });

  /**
   * The way back from a bad release is the previous version over this schema (R-04). It decides on its
   * own copies and knows no run: it has to find them up to date, and this version has to take up what
   * it wrote, during a rollout or after having come back. What that version writes is written here as
   * the administrator; what this version does runs in the company's unit of work.
   */
  describe('beside the previous version', () => {
    const copies = async (requestId: string) => ({
      step: (await db.admin.query(`SELECT "currentStep" FROM approval_requests WHERE id = $1`, [requestId]))[0].currentStep,
      decisions: await db.admin.query(
        `SELECT step_order, role_id, actor_user_id, decision, comment FROM approval_step_actions WHERE request_id = $1 ORDER BY created_at`,
        [requestId],
      ),
    });

    /** A step decided as the previous version decides it. */
    const decidedBefore = (request: ApprovalRequest, decision: ApprovalDecision, after: Parameters<EntityManager['update']>[2]) =>
      db.admin.transaction(async (manager) => {
        await manager.save(
          manager.create(ApprovalStepAction, {
            requestId: request.id,
            organizationId: ORG,
            stepOrder: 1,
            roleId: ROLE_ACCOUNTANT,
            actorUserId: ACCOUNTANT,
            decision,
            comment: 'Desde la versión anterior',
          }),
        );
        await manager.update(ApprovalRequest, { id: request.id }, after);
      });

    beforeEach(() =>
      setPolicySteps([
        { order: 1, minAmount: 0, roleId: ROLE_ACCOUNTANT },
        { order: 2, minAmount: 0, roleId: ROLE_CFO },
      ]),
    );

    it('leaves it the step and every decision, as it writes them itself', () =>
      db.asTenant(ORG, async () => {
        const request = await requestFor((await submit(3100)).id);
        expect(await copies(request.id)).toEqual({ step: 1, decisions: [] });

        await workflows.approve(request.id, accountant(), 'Conforme');
        const first = { step_order: 1, role_id: ROLE_ACCOUNTANT, actor_user_id: ACCOUNTANT, decision: 'APPROVED', comment: 'Conforme' };
        expect(await copies(request.id)).toEqual({ step: 2, decisions: [first] });

        await workflows.reject(request.id, cfo(), 'Falta el soporte');
        expect(await copies(request.id)).toEqual({
          step: 2,
          decisions: [first, { step_order: 2, role_id: ROLE_CFO, actor_user_id: CFO, decision: 'REJECTED', comment: 'Falta el soporte' }],
        });
        // Its own decisions never detach its run.
        expect((await requestFor(request.documentId)).instanceId).toBe(request.instanceId);
      }));

    it('takes up a request that version raised', () =>
      db.asTenant(ORG, async () => {
        const draft = await submit(3200);
        const { id, instanceId } = await requestFor(draft.id);
        // As it would have been written there: no run, on the first step.
        await db.admin.query(`UPDATE approval_requests SET instance_id = NULL WHERE id = $1`, [id]);
        await db.admin.query(`DELETE FROM workflow_instances WHERE id = $1`, [instanceId]);

        const [pending] = (await workflows.pendingFor(ORG)).filter((request) => request.id === id);
        expect(pending).toMatchObject({ currentStep: 1, instanceId: expect.any(String) });
        await expect(workflows.approve(id, actor(SUBMITTER, [ROLE_ACCOUNTANT]))).rejects.toMatchObject({
          messageKey: 'workflows.you_cannot_approve_request_you_raised',
        });
        await workflows.approve(id, accountant());
        expect((await workflows.approve(id, cfo())).status).toBe(ApprovalStatus.APPROVED);
        expect(await db.admin.manager.findOneByOrFail(JournalEntry, { id: draft.id })).toMatchObject({ status: JournalEntryStatus.POSTED });
      }));

    it('goes on from a step that version decided, without asking for it again', () =>
      db.asTenant(ORG, async () => {
        const request = await requestFor((await submit(3300)).id);
        await decidedBefore(request, ApprovalDecision.APPROVED, { currentStep: 2 });

        // The run that did not hear of it is closed, and nobody is asked for its step any more.
        expect(await db.admin.getRepository(WorkflowInstance).findOneByOrFail({ id: request.instanceId ?? '' })).toMatchObject({
          status: WorkflowInstanceStatus.CANCELLED,
        });
        expect(await db.admin.getRepository(WorkflowTask).countBy({ instanceId: request.instanceId ?? '', status: WorkflowTaskStatus.OPEN })).toBe(0);

        await expect(workflows.approve(request.id, accountant())).rejects.toMatchObject({ messageKey: 'workflows.you_do_not_have_permission_approve' });
        expect((await workflows.approve(request.id, cfo())).status).toBe(ApprovalStatus.APPROVED);
        expect(await workflows.historyFor(request.id, ORG)).toEqual([
          expect.objectContaining({ stepOrder: 1, actorUserId: ACCOUNTANT, comment: 'Desde la versión anterior' }),
          expect.objectContaining({ stepOrder: 2, actorUserId: CFO }),
        ]);
      }));

    it('shows how that version ended a request', () =>
      db.asTenant(ORG, async () => {
        const request = await requestFor((await submit(3400)).id);
        await decidedBefore(request, ApprovalDecision.REJECTED, { status: ApprovalStatus.REJECTED, rejectedByUserId: ACCOUNTANT, rejectedAt: new Date() });

        expect(await workflows.historyFor(request.id, ORG)).toEqual([expect.objectContaining({ decision: 'REJECTED', actorUserId: ACCOUNTANT })]);
        const { instanceId } = await requestFor(request.documentId);
        expect(await db.admin.getRepository(WorkflowInstance).findOneByOrFail({ id: instanceId ?? '' })).toMatchObject({
          status: WorkflowInstanceStatus.COMPLETED,
          result: 'rejected',
        });
      }));

    it('does not lose the other requests to one that nobody could decide', () =>
      db.asTenant(ORG, async () => {
        const lost = await requestFor((await submit(3500)).id);
        const withoutSteps = '9b000000-0000-4000-8000-0000000000fd';
        await db.admin.query(`UPDATE approval_requests SET instance_id = NULL, "policyId" = $2 WHERE id = $1`, [lost.id, withoutSteps]);
        const kept = await requestFor((await submit(3600)).id);
        await db.admin.query(`UPDATE approval_requests SET instance_id = NULL WHERE id = $1`, [kept.id]);

        const pending = new Map((await workflows.pendingFor(ORG)).map((request) => [request.id, request.currentStep]));
        expect(pending.get(kept.id)).toBe(1);
        expect(pending.get(lost.id)).toBeNull();
        await expect(workflows.approve(lost.id, accountant())).rejects.toMatchObject({ messageKey: 'workflows.request_without_open_step' });
      }));
  });

  /**
   * `startApprovalProcess` reads one policy per document type; a second one would make the chain
   * that applies depend on row order. And a step naming a role no member of this tenant can hold
   * is a document that never posts.
   */
  describe('writing policies', () => {
    const FOREIGN_ROLE = '9b000000-0000-4000-8000-0000000000f1';
    const OWN_ROLE = '9b000000-0000-4000-8000-0000000000f2';

    beforeAll(async () => {
      await db.admin.query(`DELETE FROM roles WHERE id = ANY($1::uuid[])`, [[FOREIGN_ROLE, OWN_ROLE]]);
      await db.admin.query(
        `INSERT INTO roles (id, name, permissions, organization_id)
         VALUES ($1, 'Ajeno', '', $3), ($2, 'Tesorero', '', $4)`,
        [FOREIGN_ROLE, OWN_ROLE, OTHER_ORG, ORG],
      );
    });

    it('refuses a second policy for a document type that already has one', () =>
      db.asTenant(ORG, async () => {
        await expect(
          workflows.createPolicy(
            {
              name: 'Otra',
              documentType: DocumentTypeForApproval.JOURNAL_ENTRY,
              steps: [{ order: 1, minAmount: 0, roleId: OWN_ROLE }],
            },
            ORG,
          ),
        ).rejects.toMatchObject({ messageKey: 'workflows.policy_exists_for_document_type' });
      }));

    it('refuses a step whose role belongs to another tenant', () =>
      db.asTenant(ORG, async () => {
        await expect(
          workflows.createPolicy(
            {
              name: 'Pagos',
              documentType: DocumentTypeForApproval.PAYMENT_BATCH,
              steps: [{ order: 1, minAmount: 0, roleId: FOREIGN_ROLE }],
            },
            ORG,
          ),
        ).rejects.toMatchObject({ messageKey: 'workflows.step_role_not_found' });
      }));

    it('creates a policy whose steps name this tenant\'s roles', () =>
      db.asTenant(ORG, async () => {
        const policy = await workflows.createPolicy(
          {
            name: 'Pagos',
            documentType: DocumentTypeForApproval.PAYMENT_BATCH,
            steps: [{ order: 1, minAmount: 0, roleId: OWN_ROLE }],
          },
          ORG,
        );
        expect(policy.id).toBeTruthy();
        await workflows.deletePolicy(policy.id, ORG);
      }));
  });
});
