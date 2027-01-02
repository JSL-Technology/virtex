import { Injectable, OnModuleInit } from '@nestjs/common';
import { ApprovalSource, ApprovalViewer,
  ApproveInput,
  RejectInput, PendingDecision } from '../contracts/approvals/approval-source.contract';
import { ApprovalSourceRegistry } from '../contracts/approvals/approval-source.registry';
import { PERMISSIONS } from '../shared/permissions';
import { whyCannotAct } from './workflow-engine.service';
import { WorkflowTasksService } from './workflow-tasks.service';
import { taskLink } from './workflow-notifier.service';

/**
 * Business Workflow approvals, offered in the one approvals centre beside purchasing and accounting.
 *
 * An approver should not have to know which engine raised a decision: an «Approval» node's task
 * appears in the centre with its subject and amount, and «approve»/«reject» there complete the task
 * exactly as the workflow inbox would — same locked transaction, same assignment check, same
 * comment rule for a rejection.
 */
@Injectable()
export class WorkflowEngineApprovalSource implements ApprovalSource, OnModuleInit {
  readonly sourceId = 'workflow_engine';
  readonly decidePermission = PERMISSIONS.WORKFLOW_TASK_ACT;

  constructor(
    private readonly registry: ApprovalSourceRegistry,
    private readonly tasks: WorkflowTasksService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async pendingFor(viewer: ApprovalViewer): Promise<PendingDecision[]> {
    const open = await this.tasks.openApprovals(viewer.organizationId);
    return open
      .map((task) => ({ task, why: whyCannotAct(task, viewer) }))
      // Their own request stays in sight, with the reason; a step for somebody else does not.
      .filter(({ why }) => why !== 'not_assigned')
      .map(({ task, why }) => {
        const amount = task.facts.find((fact) => fact.type === 'number' && /amount|total|monto|importe/i.test(fact.name));
        const currency = task.facts.find((fact) => /currency/i.test(fact.name));
        return {
          source: this.sourceId,
          id: task.id,
          documentTypeKey: 'approvals.document_type.workflow_task',
          number: task.subject?.label ?? task.name,
          party: task.definitionName,
          amount: amount ? Number(amount.value) : null,
          currencyCode: currency ? String(currency.value) : null,
          requestedAt: task.createdAt.toISOString(),
          route: taskLink(task.id),
          step: null,
          canDecide: why === null,
          blockedReasonKey: why === null ? null : 'approvals.blocked.own_request',
          // A task is completed once; the engine refuses a second completion on its own.
          version: null,
        };
      });
  }

  async approve(id: string, viewer: ApprovalViewer, { comment }: ApproveInput = {}): Promise<void> {
    const task = await this.tasks.get(id, viewer.organizationId);
    const outcome = task.outcomes.includes('approve') ? 'approve' : task.outcomes[0];
    await this.tasks.complete(id, viewer.organizationId, { outcome, comment }, { userId: viewer.userId, roleIds: viewer.roleIds });
  }

  async reject(id: string, viewer: ApprovalViewer, { reason }: RejectInput): Promise<void> {
    const task = await this.tasks.get(id, viewer.organizationId);
    const outcome = task.outcomes.includes('reject') ? 'reject' : task.outcomes[task.outcomes.length - 1];
    await this.tasks.complete(id, viewer.organizationId, { outcome, comment: reason }, { userId: viewer.userId, roleIds: viewer.roleIds });
  }
}
