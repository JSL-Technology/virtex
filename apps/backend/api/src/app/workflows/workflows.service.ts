import { Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, IsNull, Repository } from 'typeorm';
import { ApprovalPolicy, DocumentTypeForApproval } from './entities/approval-policy.entity';
import { ApprovalRequest, ApprovalStatus } from './entities/approval-request.entity';
import { ApprovalDecision, ApprovalStepAction } from './entities/approval-step-action.entity';
import { ApprovalHandlerRegistry } from './approval-handler.registry';
import { CreateApprovalPolicyDto, UpdateApprovalPolicyDto } from './dto/approval-policy.dto';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  InternalServerError,
  NotFoundError,
} from '../i18n/localized.exception';
import { giveRequestsTheirRun } from '../database/migrations/support/approval-runs-1790133900000';
import { AuditTrailService } from '../audit/audit.service';
import { ActionType } from '../audit/entities/audit-log.entity';
import {
  WorkflowDefinitionsService,
  WorkflowEngineService,
  WorkflowInstanceStatus,
  WorkflowTask,
  whyCannotAct,
} from '../workflow-engine/contracts/managed-process';
import {
  APPROVAL_POLICY_OWNER,
  applicableSteps,
  approvalContext,
  approvalPolicyKey,
  compileApprovalPolicy,
  stepOrderOf,
} from './approval-policy-graph';
import { APPROVAL_DECIDED, APPROVAL_REQUESTED, ApprovalDecidedEvent, ApprovalRequestedEvent } from './events/approval.events';

/** Who is acting, and under what authority. */
export interface ApprovalActor {
  userId: string;
  organizationId: string;
  /** Role ids the user holds, from the authenticated principal — never from the request body. */
  roleIds: string[];
}

/** One decision taken on a request: who, on which step, under which role, and what they said. */
export interface ApprovalStepDecision {
  id: string;
  requestId: string;
  stepOrder: number;
  roleId: string | null;
  actorUserId: string;
  decision: 'APPROVED' | 'REJECTED';
  comment: string | null;
  createdAt: Date;
}

/**
 * Approval policies, and the decisions taken under them.
 *
 * ## What this module does, and what the engine does
 *
 * A policy is a form: who has to approve a type of document, and from what amount. It runs on the
 * workflow engine like every other process of the product (audit 2026-12-18, R-24): the policy is
 * compiled to a graph (`approval-policy-graph`) and each request is a run of it. The engine keeps
 * the path, the row locks, who may act and what each person decided. This module keeps what only it
 * knows: which document the request is about, what granting or refusing it does to that document
 * —in the same transaction— and whom to tell.
 *
 * It used to be a second engine, and the copy lacked two things the first one had. It read the
 * chain from the policy at every decision, so editing a policy left the documents already waiting
 * with a step nobody could decide. And it locked nothing, so two approvers pressing the button at
 * once both decided the same step.
 *
 * ## What was broken before that, and why each part mattered
 *
 * **The approval did nothing.** `approve` marked the request APPROVED and returned. The two
 * listeners meant to post the document — in `JournalEntriesService` and `AccountsPayableService` —
 * were bound to `approval.request.approved`, an event no code in the repository emitted. So any
 * tenant with a policy accumulated approved-but-unposted documents indefinitely and could no longer
 * close a period, with no error anywhere to say why. See `ApprovalHandlerRegistry` for why the fix
 * is a handler called inside the transaction rather than the missing emit.
 *
 * **Anyone could decide anything.** `approve` and `reject` looked the request up by id alone, with
 * no `organizationId`, and the controller put no permission on either route. `reject` additionally
 * checked no role and recorded no actor. Any authenticated user of any tenant could therefore
 * reject any approval request in the system by guessing or enumerating a uuid — blocking another
 * customer's invoices and journal entries, leaving no trace of who did it.
 *
 * **There was no segregation of duties.** The request did not record who raised it, so nothing
 * could compare submitter with approver: a user holding the step's role composed a journal entry
 * and approved their own entry. That is the one control the feature exists to provide.
 *
 * **The chain was not a record.** `approvedByUserId` was written only on the final step, so in a
 * multi-step policy the intermediate approvers left no trace of any kind. Each decision is now a
 * completed task of the run (`historyFor`).
 *
 * **Step selection was arbitrary.** `policy.steps.find(step => amount >= step.minAmount)` returned
 * the first step in relation order whose threshold was met, so a policy whose steps were stored out
 * of order skipped escalation levels silently.
 */
@Injectable()
export class WorkflowsService {
  private readonly logger = new Logger(WorkflowsService.name);

  constructor(
    @InjectRepository(ApprovalPolicy)
    private readonly policyRepository: Repository<ApprovalPolicy>,
    @InjectRepository(ApprovalRequest)
    private readonly requestRepository: Repository<ApprovalRequest>,
    private readonly handlers: ApprovalHandlerRegistry,
    private readonly auditTrail: AuditTrailService,
    private readonly dataSource: DataSource,
    private readonly engine: WorkflowEngineService,
    private readonly definitions: WorkflowDefinitionsService,
    /** Optional so the flow runs without listeners (unit tests); nothing depends on being heard. */
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  // ───────────────────────────────────────────────────────────────────────────
  // Policies
  // ───────────────────────────────────────────────────────────────────────────

  async createPolicy(
    dto: CreateApprovalPolicyDto,
    organizationId: string,
  ): Promise<ApprovalPolicy> {
    this.assertStepsAreCoherent(dto.steps);
    // `startApprovalProcess` reads one policy per document type with `findOne`: a second policy for
    // the same type would make which chain applies depend on row order.
    const existing = await this.policyRepository.count({
      where: { organizationId, documentType: dto.documentType },
    });
    if (existing > 0) {
      throw new ConflictError('workflows.policy_exists_for_document_type', {
        documentType: dto.documentType,
      });
    }
    await this.assertRolesBelongToTenant(dto.steps, organizationId);
    const policy = this.policyRepository.create({ ...dto, organizationId });
    return this.policyRepository.save(policy);
  }

  async getPolicies(organizationId: string): Promise<ApprovalPolicy[]> {
    return this.policyRepository.find({
      where: { organizationId },
      relations: ['steps'],
      order: { steps: { order: 'ASC' } },
    });
  }

  async updatePolicy(
    policyId: string,
    dto: UpdateApprovalPolicyDto,
    organizationId: string,
  ): Promise<ApprovalPolicy> {
    if (dto.steps) this.assertStepsAreCoherent(dto.steps);
    const policy = await this.policyRepository.findOne({
      where: { id: policyId, organizationId },
      relations: ['steps'],
    });
    if (!policy) throw new NotFoundError('workflows.approval_policy_not_found');
    if (dto.steps) await this.assertRolesBelongToTenant(dto.steps, organizationId);

    const updated = this.policyRepository.merge(policy, dto);
    return this.policyRepository.save(updated);
  }

  async deletePolicy(policyId: string, organizationId: string): Promise<void> {
    const pending = await this.requestRepository.count({
      where: { organizationId, policyId, status: ApprovalStatus.PENDING },
    });
    if (pending > 0) {
      // They could still be decided —each runs on the chain it started on— but under a policy that
      // no longer exists. Whoever deletes it decides those first.
      throw new BadRequestError('workflows.policy_cannot_deleted_has_pending_pending', { pending });
    }
    await this.dataSource.transaction(async (manager) => {
      const result = await manager.delete(ApprovalPolicy, { id: policyId, organizationId });
      if (result.affected === 0) {
        throw new NotFoundError('workflows.approval_policy_not_found');
      }
      await this.definitions.retireManaged(manager, APPROVAL_POLICY_OWNER, approvalPolicyKey(policyId), organizationId);
    });
  }

  /**
   * A step names the role that decides it. A role of another tenant, or one that does not exist,
   * makes the step undecidable — no user of this organisation can ever hold it — and every
   * document reaching that step stays unposted. System roles (no organisation) are shared.
   */
  private async assertRolesBelongToTenant(steps: { roleId: string }[], organizationId: string): Promise<void> {
    const ids = [...new Set((steps ?? []).map((step) => step.roleId))];
    if (ids.length === 0) return;
    const rows: { id: string }[] = await this.dataSource.query(
      `SELECT id FROM roles WHERE id = ANY($1::uuid[]) AND (organization_id = $2 OR organization_id IS NULL)`,
      [ids, organizationId],
    );
    if (rows.length !== ids.length) {
      throw new BadRequestError('workflows.step_role_not_found');
    }
  }

  /** Two steps with the same order make the chain's traversal depend on row order. */
  private assertStepsAreCoherent(steps: { order: number; minAmount: number }[]): void {
    if (!steps || steps.length === 0) return;
    const orders = new Set(steps.map((step) => step.order));
    if (orders.size !== steps.length) {
      throw new BadRequestError('workflows.two_steps_policy_share_same_order');
    }
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Raising a request
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Decide whether `documentId` needs approval, and open the request if it does.
   *
   * Runs on the caller's `EntityManager`: the request has to be written in the same transaction as
   * the document it refers to, or a rolled-back document leaves an approval request pointing at
   * nothing.
   *
   * Returns `null` when no policy applies — the caller then posts directly, which is the path every
   * tenant without a configured policy takes.
   */
  async startApprovalProcess(
    organizationId: string,
    documentId: string,
    documentType: DocumentTypeForApproval,
    amount: number,
    requestedByUserId: string | null = null,
    manager?: EntityManager,
  ): Promise<ApprovalRequest | null> {
    const em = manager ?? this.dataSource.manager;

    const policy = await em.findOne(ApprovalPolicy, {
      where: { organizationId, documentType },
      relations: ['steps'],
    });
    const chain = applicableSteps(policy?.steps ?? [], amount);
    if (!policy || chain.length === 0) return null;

    const definition = await this.definitions.ensureManaged(
      em,
      {
        owner: APPROVAL_POLICY_OWNER,
        key: approvalPolicyKey(policy.id),
        name: policy.name,
        graph: compileApprovalPolicy(policy.steps),
      },
      organizationId,
    );
    const run = await this.engine.startWithin(
      em,
      definition,
      {
        context: approvalContext(amount),
        subject: { type: documentType.toLowerCase(), id: documentId },
        startedByUserId: requestedByUserId,
      },
      organizationId,
    );

    const saved = await em.save(
      em.create(ApprovalRequest, {
        organizationId,
        documentId,
        documentType,
        policyId: policy.id,
        instanceId: run.id,
        status: ApprovalStatus.PENDING,
        requestedByUserId,
        amount,
        currentStep: chain[0].order,
      }),
    );

    await this.auditTrail.recordWithManager(em, {
      userId: requestedByUserId,
      organizationId,
      entity: 'approval_requests',
      entityId: saved.id,
      actionType: ActionType.CREATE,
      newValue: {
        event: 'approval-requested',
        documentType,
        documentId,
        amount,
        steps: chain.map((step) => step.order),
      },
    });

    return saved;
  }

  /**
   * Tell the approvers of a request's open step that it is waiting for them (QA B-02).
   *
   * Called by whoever owns the transaction that raised the request, once it has committed —
   * `startApprovalProcess` runs inside the caller's transaction and cannot know when that is.
   * Never throws: the request exists either way, and a notice that fails is logged.
   */
  async announcePending(requestId: string): Promise<void> {
    try {
      const request = await this.requestRepository.findOne({ where: { id: requestId } });
      if (!request?.instanceId || request.status !== ApprovalStatus.PENDING) return;
      const [task] = await this.engine.openTasksFor([request.instanceId], request.organizationId);
      if (task) this.announceStep(request, task);
    } catch (error) {
      this.logger.warn(`Approval ${requestId} raised but not announced: ${(error as Error).message}`);
    }
  }

  /** The approvers of the step now open are told. Published after the commit, never inside it. */
  private announceStep(request: ApprovalRequest, task: WorkflowTask): void {
    const event: ApprovalRequestedEvent = {
      organizationId: request.organizationId,
      requestId: request.id,
      documentType: request.documentType,
      documentId: request.documentId,
      amount: Number(request.amount),
      roleId: task.assigneeRoleId,
      stepOrder: stepOrderOf(task.nodeId),
      requestedByUserId: request.requestedByUserId ?? null,
    };
    this.events?.emit(APPROVAL_REQUESTED, event);
  }

  /** Whoever raised the request is told how it ended. */
  private announceDecision(
    request: ApprovalRequest,
    decision: 'APPROVED' | 'REJECTED',
    actorUserId: string,
    reason?: string,
  ): void {
    const event: ApprovalDecidedEvent = {
      organizationId: request.organizationId,
      requestId: request.id,
      documentType: request.documentType,
      documentId: request.documentId,
      decision,
      requestedByUserId: request.requestedByUserId ?? null,
      actorUserId,
      reason: reason ?? null,
    };
    this.events?.emit(APPROVAL_DECIDED, event);
  }

  /**
   * How many approval steps a document of this type and amount would go through — without raising
   * a request. For the screen to say, before the person submits, whether their document will be
   * posted at once or wait for someone: the same policy lookup `startApprovalProcess` makes.
   */
  async approvalSteps(organizationId: string, documentType: DocumentTypeForApproval, amount: number): Promise<number> {
    const policy = await this.dataSource.manager.findOne(ApprovalPolicy, {
      where: { organizationId, documentType },
      relations: ['steps'],
    });
    return applicableSteps(policy?.steps ?? [], amount).length;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Deciding
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Grant one step. On the final step, post the document in the same transaction.
   */
  async approve(requestId: string, actor: ApprovalActor, comment?: string): Promise<ApprovalRequest> {
    // Announced once the transaction has committed: a notice about an approval that rolled back
    // would tell somebody to act on something that did not happen.
    const { request, open } = await this.dataSource.transaction(async (manager) => {
      const decided = await this.decide(manager, requestId, actor, 'approve', comment);
      const step = stepOrderOf(decided.task.nodeId);

      if (decided.open) {
        await manager.update(ApprovalRequest, { id: requestId }, { currentStep: decided.request.currentStep });
        await this.recordDecision(manager, decided.request, actor, 'approval-step-granted', {
          step,
          nextStep: decided.request.currentStep,
        });
        return decided;
      }

      decided.request.status = ApprovalStatus.APPROVED;
      decided.request.approvedByUserId = actor.userId;
      decided.request.approvedAt = new Date();
      const approved = await manager.save(decided.request);

      // Inside the transaction. See `ApprovalHandlerRegistry`: an approval whose document did not
      // post is the failure this whole rebuild exists to remove, and a post-commit listener
      // reintroduces it.
      const handler = this.handlers.get(approved.typedDocumentType);
      if (!handler) {
        // Better to refuse the approval than to grant one that will never take effect.
        throw new InternalServerError('workflows.no_handler_registered_documents_type_document', {
          documentType: approved.documentType,
        });
      }
      await handler.onApproved({
        manager,
        documentId: approved.documentId,
        organizationId: approved.organizationId,
        actorUserId: actor.userId,
      });

      await this.recordDecision(manager, approved, actor, 'approval-granted', { step });
      return decided;
    });

    if (open) {
      this.announceStep(request, open);
    } else {
      this.announceDecision(request, 'APPROVED', actor.userId);
      this.logger.log(`Solicitud ${request.id} (${request.documentType}) aprobada por ${actor.userId}.`);
    }
    return request;
  }

  /** Refuse the request. The document is told, in the same transaction. */
  async reject(requestId: string, actor: ApprovalActor, reason: string): Promise<ApprovalRequest> {
    const trimmed = (reason ?? '').trim();
    if (!trimmed) throw new BadRequestError('workflows.reason_rejection_required');

    const { request } = await this.dataSource.transaction(async (manager) => {
      const decided = await this.decide(manager, requestId, actor, 'reject', trimmed);
      decided.request.status = ApprovalStatus.REJECTED;
      decided.request.rejectionReason = trimmed;
      decided.request.rejectedByUserId = actor.userId;
      decided.request.rejectedAt = new Date();
      const rejected = await manager.save(decided.request);

      await this.handlers.get(rejected.typedDocumentType)?.onRejected?.({
        manager,
        documentId: rejected.documentId,
        organizationId: rejected.organizationId,
        actorUserId: actor.userId,
        reason: trimmed,
      });

      await this.recordDecision(manager, rejected, actor, 'approval-rejected', {
        step: stepOrderOf(decided.task.nodeId),
        reason: trimmed,
      });
      return decided;
    });
    this.announceDecision(request, 'REJECTED', actor.userId, trimmed);
    return request;
  }

  /**
   * Withdraw the open request of a document its author takes back, in the caller's transaction, and
   * the run it waits on. There may be none: somebody has just decided it.
   *
   * The caller locks its document after this and not before: deciding a request locks the request
   * first and the document second, and the opposite order would have the two wait for each other.
   */
  async cancelPending(
    manager: EntityManager,
    organizationId: string,
    documentType: DocumentTypeForApproval,
    documentId: string,
    actorUserId: string,
  ): Promise<void> {
    const request = await manager.findOne(ApprovalRequest, {
      where: { organizationId, documentType, documentId, status: ApprovalStatus.PENDING },
      lock: { mode: 'pessimistic_write' },
    });
    if (!request) return;
    const instanceId = await this.runOf(manager, request);
    if (instanceId) await this.engine.cancelWithin(manager, APPROVAL_POLICY_OWNER, instanceId, organizationId, actorUserId);
    await manager.update(ApprovalRequest, { id: request.id, organizationId }, { status: ApprovalStatus.CANCELLED });
    await this.auditTrail.recordWithManager(manager, {
      userId: actorUserId,
      organizationId,
      entity: 'approval_requests',
      entityId: request.id,
      actionType: ActionType.UPDATE,
      newValue: { event: 'approval-withdrawn', documentType, documentId },
    });
  }

  /** The run of a request this transaction holds, given to it now when the previous version wrote it. */
  private async runOf(manager: EntityManager, request: ApprovalRequest): Promise<string | null> {
    if (request.instanceId) return request.instanceId;
    await this.adopt(request.organizationId, manager);
    return (await manager.findOneByOrFail(ApprovalRequest, { id: request.id })).instanceId;
  }

  /**
   * Give a run to the requests of this tenant the previous version wrote.
   *
   * It writes none: it did not know the workflow engine. That happens when it serves beside this
   * one during a rollout, or when it came back for a while. Every reading calls this first, so nobody
   * finds a request without its step; it asks an index that is otherwise empty. It leaves with the
   * copies the previous version needs (tools/db/awaiting-removal.json).
   */
  async adopt(organizationId: string, manager?: EntityManager): Promise<void> {
    const requests = manager ? manager.getRepository(ApprovalRequest) : this.requestRepository;
    if (!(await requests.exists({ where: { organizationId, instanceId: IsNull() } }))) return;
    const convert = (tx: EntityManager) =>
      giveRequestsTheirRun(tx, {
        organizationId,
        // Its policy was left without steps. It stays without a run, as nobody could decide it.
        onUndecidable: (error) => this.logger.error(error.message),
      });
    await (manager ? convert(manager) : this.dataSource.transaction(convert));
  }

  /** Requests this tenant has open, for the approval inbox, each with the step it waits on. */
  async pendingFor(organizationId: string): Promise<ApprovalRequest[]> {
    await this.adopt(organizationId);
    const pending = await this.requestRepository.find({
      where: { organizationId, status: ApprovalStatus.PENDING },
      order: { id: 'ASC' },
    });
    const tasks = await this.openSteps(pending, organizationId);
    for (const request of pending) {
      request.currentStep = stepOrderOf(tasks.get(request.id)?.nodeId ?? '');
    }
    return pending;
  }

  /** The step each pending request waits on, by request. */
  async openSteps(requests: readonly ApprovalRequest[], organizationId: string): Promise<Map<string, WorkflowTask>> {
    const tasks = await this.engine.openTasksFor(
      requests.flatMap((request) => request.instanceId ?? []),
      organizationId,
    );
    const byRun = new Map(tasks.map((task) => [task.instanceId, task]));
    return new Map(
      requests.flatMap((request) => {
        const task = request.instanceId ? byRun.get(request.instanceId) : undefined;
        return task ? [[request.id, task] as const] : [];
      }),
    );
  }

  /** The decisions taken on one request, oldest first. */
  async historyFor(requestId: string, organizationId: string): Promise<ApprovalStepDecision[]> {
    await this.adopt(organizationId);
    const request = await this.requestRepository.findOne({ where: { id: requestId, organizationId } });
    if (!request) throw new NotFoundError('workflows.approval_request_not_found');
    if (!request.instanceId) return [];
    const tasks = await this.engine.decisionsOf(request.instanceId, organizationId);
    return tasks.map((task) => ({
      id: task.id,
      requestId,
      stepOrder: stepOrderOf(task.nodeId) ?? 0,
      // The role as it was when the step opened, so a later role change cannot rewrite history.
      roleId: task.assigneeRoleId,
      actorUserId: task.completedByUserId ?? '',
      decision: task.outcome === 'reject' ? 'REJECTED' : 'APPROVED',
      comment: task.comment,
      createdAt: task.completedAt ?? task.updatedAt,
    }));
  }

  /**
   * Take one decision on the request's open step, or refuse.
   *
   * Scoped to the actor's tenant — the whole reason a user of one organization could reject another
   * organization's documents was that this lookup used to be `findOneBy({ id })`. The request row
   * is locked first: of two people deciding at once, the second waits here and then finds the step
   * already decided.
   */
  private async decide(
    manager: EntityManager,
    requestId: string,
    actor: ApprovalActor,
    outcome: 'approve' | 'reject',
    comment?: string,
  ): Promise<{ request: ApprovalRequest; task: WorkflowTask; open: WorkflowTask | null }> {
    const request = await manager.findOne(ApprovalRequest, {
      where: { id: requestId, organizationId: actor.organizationId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!request) throw new NotFoundError('workflows.approval_request_not_found');
    if (request.status !== ApprovalStatus.PENDING) {
      throw new BadRequestError('workflows.request_has_already_processed');
    }

    request.instanceId = await this.runOf(manager, request);
    const runs = request.instanceId ? [request.instanceId] : [];

    const [task] = await this.engine.openTasksFor(runs, request.organizationId, manager);
    // A pending request always waits on a step: both are written in one transaction.
    if (!task) throw new InternalServerError('workflows.request_without_open_step', { requestId });
    // The engine would refuse too; this says it in the words of an approval.
    const why = whyCannotAct(task, actor);
    if (why === 'own_request') throw new ForbiddenError('workflows.you_cannot_approve_request_you_raised');
    if (why) throw new ForbiddenError('workflows.you_do_not_have_permission_approve');

    const run = await this.engine.completeTaskWithin(
      manager,
      APPROVAL_POLICY_OWNER,
      task.id,
      request.organizationId,
      { outcome, comment },
      actor,
    );
    const [open = null] =
      run.status === WorkflowInstanceStatus.RUNNING
        ? await this.engine.openTasksFor(runs, request.organizationId, manager)
        : [];
    request.currentStep = stepOrderOf((open ?? task).nodeId);
    // The previous version's copy. After the task: that order is how the database tells whose
    // decision it is (migration 1790133900000).
    await manager.insert(ApprovalStepAction, {
      requestId,
      organizationId: request.organizationId,
      stepOrder: stepOrderOf(task.nodeId) ?? 0,
      roleId: task.assigneeRoleId,
      actorUserId: actor.userId,
      decision: outcome === 'reject' ? ApprovalDecision.REJECTED : ApprovalDecision.APPROVED,
      comment: comment ?? null,
    });
    return { request, task, open };
  }

  private async recordDecision(
    manager: EntityManager,
    request: ApprovalRequest,
    actor: ApprovalActor,
    event: string,
    detail: Record<string, unknown>,
  ): Promise<void> {
    await this.auditTrail.recordWithManager(manager, {
      userId: actor.userId,
      organizationId: request.organizationId,
      entity: 'approval_requests',
      entityId: request.id,
      actionType: ActionType.UPDATE,
      newValue: {
        event,
        status: request.status,
        documentType: request.documentType,
        documentId: request.documentId,
        ...detail,
      },
    });
  }
}
