import { Injectable, OnModuleInit } from '@nestjs/common';
import { WorkflowApprovalOutcome } from '@virtex/shared/types';
import { ConflictError } from '../i18n/localized.exception';
import { ApprovalSource, ApprovalViewer, PendingDecision } from '../contracts/approvals/approval-source.contract';
import { ApprovalSourceRegistry } from '../contracts/approvals/approval-source.registry';
import { PERMISSIONS } from '../shared/permissions';
import { whyCannotAct } from './workflow-engine.service';
import { InboxTask, WorkflowTasksService } from './workflow-tasks.service';
import { taskNotice } from './workflow-notifier.service';

const ANSWERED_ON_THE_STEP = 'approvals.blocked.answered_on_the_step';

/** Whether «approve» and «reject» are what the step asks, and all it asks. */
const answeredHere = (task: Pick<InboxTask, 'outcomes' | 'form'>): boolean =>
  Object.values(WorkflowApprovalOutcome).every((outcome) => task.outcomes.includes(outcome)) && !task.form?.some((field) => field.required);

/**
 * Business Workflow approvals, offered in the one approvals centre beside purchasing and accounting.
 *
 * An approver should not have to know which engine raised a decision: an «Approval» node's task
 * appears in the centre with its subject and amount, and «approve»/«reject» there complete the task
 * exactly as the workflow inbox would — same locked transaction, same assignment check, same
 * comment rule for a rejection. A step that answers in other words, or asks for something besides, is
 * shown and answered on its own page: the first of its answers is not «approve» for being the first.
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
        const blockedReasonKey = why ? 'approvals.blocked.own_request' : answeredHere(task) ? null : ANSWERED_ON_THE_STEP;
        return {
          source: this.sourceId,
          id: task.id,
          documentTypeKey: 'approvals.document_type.workflow_task',
          number: task.subject?.label ?? task.name,
          party: task.definitionName,
          amount: task.decisionAmount?.amount ?? null,
          currencyCode: task.decisionAmount?.currencyCode ?? null,
          requestedAt: task.createdAt.toISOString(),
          destination: taskNotice(task.id),
          step: null,
          canDecide: blockedReasonKey === null,
          blockedReasonKey,
        };
      });
  }

  async approve(id: string, viewer: ApprovalViewer, comment?: string): Promise<void> {
    await this.answer(id, viewer, WorkflowApprovalOutcome.APPROVE, comment);
  }

  async reject(id: string, viewer: ApprovalViewer, reason: string): Promise<void> {
    await this.answer(id, viewer, WorkflowApprovalOutcome.REJECT, reason);
  }

  private async answer(id: string, viewer: ApprovalViewer, outcome: WorkflowApprovalOutcome, comment?: string): Promise<void> {
    const task = await this.tasks.get(id, viewer.organizationId);
    if (!answeredHere(task)) throw new ConflictError(ANSWERED_ON_THE_STEP);
    await this.tasks.complete(id, viewer.organizationId, { outcome, comment }, { userId: viewer.userId, roleIds: viewer.roleIds });
  }
}
