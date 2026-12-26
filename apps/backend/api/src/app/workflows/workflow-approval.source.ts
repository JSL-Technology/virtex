import { Injectable, OnModuleInit } from '@nestjs/common';
import { Repository } from 'typeorm';
import {
  ApprovalSource,
  ApprovalViewer,
  ApproveInput,
  RejectInput,
  PendingDecision,
} from '../contracts/approvals/approval-source.contract';
import { ApprovalSourceRegistry } from '../contracts/approvals/approval-source.registry';
import { PERMISSIONS } from '../shared/permissions';
import { whyCannotAct } from '../workflow-engine/contracts/managed-process';
import { stepOrderOf } from './approval-policy-graph';
import { ApprovalRequest, ApprovalStatus } from './entities/approval-request.entity';
import { WorkflowsService } from './workflows.service';
import { InjectTenantRepository } from '../shared/tenancy/tenant-unit-of-work';

/** Where each workflow document lives in the client, so it can be read before it is decided. */
const ROUTES: Record<string, (documentId: string) => string> = {
  VENDOR_BILL: (id) => `/accounts-payable/${id}`,
  JOURNAL_ENTRY: (id) => `/accounting/journal-entries/${id}`,
  PAYMENT_BATCH: () => '/accounts-payable/payments',
  PERIOD_REOPENING: () => '/accounting/periods',
  AUDIT_ADJUSTMENT: () => '/accounting/audit-adjustments',
};

/**
 * The approval policies as a source of pending decisions (QA A-11).
 *
 * `canDecide` asks the engine's own rule, the one that will accept or refuse the decision, so the
 * inbox offers the buttons exactly where they work.
 */
@Injectable()
export class WorkflowApprovalSource implements ApprovalSource, OnModuleInit {
  readonly sourceId = 'workflow';
  readonly decidePermission = PERMISSIONS.WORKFLOWS_DECIDE;

  constructor(
    private readonly registry: ApprovalSourceRegistry,
    private readonly workflows: WorkflowsService,
    @InjectTenantRepository(ApprovalRequest) private readonly requests: Repository<ApprovalRequest>,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async pendingFor(viewer: ApprovalViewer): Promise<PendingDecision[]> {
    await this.workflows.adopt(viewer.organizationId);
    const pending = await this.requests.find({
      where: { organizationId: viewer.organizationId, status: ApprovalStatus.PENDING },
      order: { id: 'ASC' },
    });
    if (pending.length === 0) return [];

    const steps = await this.workflows.openSteps(pending, viewer.organizationId);

    return pending.map((request) => {
      const task = steps.get(request.id);
      const why = task ? whyCannotAct(task, viewer) : 'not_assigned';
      return {
        source: this.sourceId,
        id: request.id,
        documentTypeKey: `approvals.document_type.${request.documentType.toLowerCase()}`,
        number: request.documentId.slice(0, 8),
        party: null,
        amount: request.amount === null || request.amount === undefined ? null : Number(request.amount),
        currencyCode: null,
        requestedAt: null,
        route: ROUTES[request.documentType]?.(request.documentId) ?? null,
        step: task ? stepOrderOf(task.nodeId) : null,
        canDecide: why === null,
        blockedReasonKey:
          why === null ? null : why === 'own_request' ? 'approvals.blocked.own_request' : 'approvals.blocked.not_your_step',
        // A request is decided at its current step; the document it gates is versioned by its own
        // domain, which checks its own rules when the decision reaches it.
        version: null,
      };
    });
  }

  async approve(id: string, viewer: ApprovalViewer, { comment }: ApproveInput = {}): Promise<void> {
    await this.workflows.approve(id, this.actor(viewer), comment);
  }

  async reject(id: string, viewer: ApprovalViewer, { reason }: RejectInput): Promise<void> {
    await this.workflows.reject(id, this.actor(viewer), reason);
  }

  private actor(viewer: ApprovalViewer) {
    return { userId: viewer.userId, organizationId: viewer.organizationId, roleIds: [...viewer.roleIds] };
  }
}
