import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, In, Repository, SelectQueryBuilder } from 'typeorm';
import { WorkflowAmounts, WorkflowDecisionAmount, WorkflowFact, WorkflowTaskStatus, WorkflowTaskView } from '@virtex/shared/types';
import { NotFoundError } from '../i18n/localized.exception';
import { WorkflowDefinition } from './entities/workflow-definition.entity';
import { WorkflowInstance } from './entities/workflow-instance.entity';
import { WorkflowTask } from './entities/workflow-task.entity';
import { TaskActor, WorkflowEngineService } from './workflow-engine.service';
import { WorkflowDirectoryService } from './workflow-directory.service';
import { CompleteTaskDto } from './dto/workflow.dto';
import { decisionAmount, runAmounts, runFacts } from './workflow-data';

/** A task as the inbox shows it: with what it is about and enough data to decide without digging. */
export interface InboxTask extends WorkflowTask {
  subject: WorkflowInstance['subject'];
  definitionName: string | null;
  definitionVersion: number | null;
  instanceStatus: WorkflowInstance['status'] | null;
  startedByName: string | null;
  assigneeName: string | null;
  completedByName: string | null;
  /** What is decided, in money, when the process or its document says so. */
  decisionAmount: WorkflowDecisionAmount | null;
  /** The rest of the process's data worth showing at decision time: declared ones, in declared order. */
  facts: WorkflowFact[];
  /** Which of that data, and of what the step asks for, is money, and in which currency. */
  amounts: WorkflowAmounts;
  overdue: boolean;
}

const MAX_FACTS = 12;

/** A step of a process another module manages is decided in that module's screens, not here. */
const NOT_MANAGED = `NOT EXISTS (SELECT 1 FROM workflow_instances mi JOIN workflow_definitions md ON md.id = mi.definition_id
  WHERE mi.id = t.instance_id AND md.managed_by IS NOT NULL)`;

/**
 * The human side of a workflow: the task inbox and completing a task.
 *
 * A task names who may act — a specific user, or any holder of a role — and the engine enforces it
 * inside the same locked transaction that completes the task, so the check and the decision can
 * never be separated by a concurrent change.
 */
@Injectable()
export class WorkflowTasksService {
  constructor(
    @InjectRepository(WorkflowTask)
    private readonly tasks: Repository<WorkflowTask>,
    @InjectRepository(WorkflowInstance)
    private readonly instances: Repository<WorkflowInstance>,
    @InjectRepository(WorkflowDefinition)
    private readonly definitions: Repository<WorkflowDefinition>,
    private readonly engine: WorkflowEngineService,
    private readonly directory: WorkflowDirectoryService,
  ) {}

  /**
   * The tasks this person may act on (`open`), or the ones they decided recently (`done`).
   */
  async inbox(organizationId: string, actor: TaskActor, view: WorkflowTaskView = 'open'): Promise<InboxTask[]> {
    const qb = this.unmanaged(organizationId);
    if (view === 'open') {
      qb.andWhere('t.status = :status', { status: WorkflowTaskStatus.OPEN }).andWhere(
        new Brackets((w) => {
          w.where('t.assignee_user_id = :userId', { userId: actor.userId });
          if (actor.roleIds.length) {
            w.orWhere('(t.assignee_user_id IS NULL AND t.assignee_role_id IN (:...roleIds))', { roleIds: [...actor.roleIds] });
          }
        }),
      );
      qb.andWhere('(t.excluded_user_id IS NULL OR t.excluded_user_id <> :userId)', { userId: actor.userId });
      qb.orderBy('t.due_at', 'ASC', 'NULLS LAST').addOrderBy('t.created_at', 'ASC');
    } else {
      qb.andWhere('t.completed_by_user_id = :userId', { userId: actor.userId })
        .andWhere('t.status = :status', { status: WorkflowTaskStatus.COMPLETED })
        .orderBy('t.completed_at', 'DESC')
        .take(100);
    }
    return this.decorate(await qb.getMany(), organizationId);
  }

  async get(id: string, organizationId: string): Promise<InboxTask> {
    const task = await this.unmanaged(organizationId).andWhere('t.id = :id', { id }).getOne();
    if (!task) throw new NotFoundError('workflow_engine.task_not_found');
    const [decorated] = await this.decorate([task], organizationId);
    return decorated;
  }

  complete(id: string, organizationId: string, dto: CompleteTaskDto, actor: TaskActor): Promise<WorkflowInstance> {
    return this.engine.completeTask(id, organizationId, { outcome: dto.outcome, formData: dto.formData, comment: dto.comment }, actor);
  }

  /** Open approval-type tasks for the approvals centre, decorated the same way. */
  async openApprovals(organizationId: string): Promise<InboxTask[]> {
    const open = await this.unmanaged(organizationId)
      .andWhere(`t.status = :status AND t.node_type = 'approval'`, { status: WorkflowTaskStatus.OPEN })
      .orderBy('t.createdAt', 'ASC')
      .take(500)
      .getMany();
    return this.decorate(open, organizationId);
  }

  private unmanaged(organizationId: string): SelectQueryBuilder<WorkflowTask> {
    return this.tasks.createQueryBuilder('t').where('t.organization_id = :organizationId', { organizationId }).andWhere(NOT_MANAGED);
  }

  private async decorate(tasks: WorkflowTask[], organizationId: string): Promise<InboxTask[]> {
    if (tasks.length === 0) return [];
    const instances = await this.instances.find({ where: { organizationId, id: In([...new Set(tasks.map((t) => t.instanceId))]) } });
    const instanceBy = new Map(instances.map((i) => [i.id, i]));
    const definitions = instances.length
      ? await this.definitions.find({ where: { organizationId, id: In([...new Set(instances.map((i) => i.definitionId))]) } })
      : [];
    const definitionBy = new Map(definitions.map((d) => [d.id, d]));
    const names = await this.directory.names(
      organizationId,
      [...instances.map((i) => i.startedByUserId), ...tasks.flatMap((t) => [t.assigneeUserId, t.completedByUserId])],
    );
    const now = Date.now();

    return tasks.map((task) => {
      const instance = instanceBy.get(task.instanceId);
      const definition = instance ? definitionBy.get(instance.definitionId) : undefined;
      const context = instance?.context ?? {};
      return Object.assign(task, {
        subject: instance?.subject ?? null,
        definitionName: definition?.name ?? null,
        definitionVersion: definition?.version ?? null,
        instanceStatus: instance?.status ?? null,
        startedByName: instance?.startedByUserId ? (names.get(instance.startedByUserId) ?? null) : null,
        assigneeName: task.assigneeUserId ? (names.get(task.assigneeUserId) ?? null) : null,
        completedByName: task.completedByUserId ? (names.get(task.completedByUserId) ?? null) : null,
        decisionAmount: definition ? decisionAmount(definition, context) : null,
        facts: definition ? runFacts(definition, context, MAX_FACTS) : [],
        amounts: definition ? runAmounts(definition, context) : {},
        overdue: task.status === WorkflowTaskStatus.OPEN && !!task.dueAt && task.dueAt.getTime() < now,
      });
    });
  }
}
