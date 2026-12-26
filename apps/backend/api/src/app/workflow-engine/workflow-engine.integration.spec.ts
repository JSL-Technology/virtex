import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';
import { WorkflowGraph, WorkflowNodeType } from './contracts/workflow-graph';
import { WorkflowDefinition, WorkflowDefinitionStatus } from './entities/workflow-definition.entity';
import { WorkflowInstance, WorkflowInstanceStatus } from './entities/workflow-instance.entity';
import { WorkflowTask, WorkflowTaskStatus } from './entities/workflow-task.entity';
import { WorkflowTransition } from './entities/workflow-transition.entity';
import { WorkflowActionRegistry } from './workflow-action.registry';
import { WorkflowEngineService } from './workflow-engine.service';
import { WorkflowNotifier } from './workflow-notifier.service';

const USER = '11111111-1111-4111-8111-111111111111';

/**
 * The engine against a real PostgreSQL: the properties that only a database can prove — row locks
 * serialising a double completion, timers resuming past the wait, a failed run resuming in place.
 */
describeWithDb('WorkflowEngineService (integration)', () => {
  let db: AppRoleHarness;
  let organizationId: string;
  let engine: WorkflowEngineService;
  const registry = new WorkflowActionRegistry();
  const notifier = { taskCreated: jest.fn(), taskClosed: jest.fn(), taskOverdue: jest.fn(), instanceFailed: jest.fn() };
  let failNext = true;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'Workflow engine');
    registry.register({
      key: 'flaky',
      labelKey: 'x',
      params: [],
      run: async () => {
        if (failNext) {
          failNext = false;
          throw new Error('downstream unavailable');
        }
        return { patch: { flaky: 'ok' } };
      },
    });
    registry.register({
      key: 'always_error',
      labelKey: 'x',
      outcomes: ['ok', 'error'],
      params: [],
      run: async () => ({ outcome: 'error', summaryKey: 'workflow_engine.webhook_result.private_address' }),
    });
    engine = new WorkflowEngineService(db.uow, registry, notifier as unknown as WorkflowNotifier);
  });

  afterAll(() => dropTestOrganization(db.admin, organizationId));

  async function publish(graph: WorkflowGraph): Promise<WorkflowDefinition> {
    const repo = db.uow.getRepository(WorkflowDefinition);
    return repo.save(
      repo.create({
        organizationId,
        key: `k-${Math.random().toString(36).slice(2, 10)}`,
        name: 'Proceso de prueba',
        description: null,
        version: 1,
        status: WorkflowDefinitionStatus.PUBLISHED,
        graph,
        trigger: { mode: 'manual' },
        createdByUserId: null,
        updatedByUserId: null,
        publishedAt: new Date(),
        publishedByUserId: null,
      }),
    );
  }

  const transitions = (instanceId: string) =>
    db.uow.getRepository(WorkflowTransition).find({ where: { instanceId }, order: { createdAt: 'ASC' } });

  afterAll(() => db?.close());

  it('resumes a timer past its wait instead of re-arming it', () =>
    db.asTenant(organizationId, async () => {
      const definition = await publish({
        nodes: [
          { id: 's', type: WorkflowNodeType.START },
          { id: 'w', type: WorkflowNodeType.TIMER, config: { timerMinutes: 1 } },
          { id: 'e', type: WorkflowNodeType.END, name: 'Hecho' },
        ],
        edges: [
          { id: '1', from: 's', to: 'w' },
          { id: '2', from: 'w', to: 'e' },
        ],
      });
      const started = await engine.start(definition, {}, organizationId);
      expect(started.status).toBe(WorkflowInstanceStatus.RUNNING);
      expect(started.nextWakeAt).not.toBeNull();

      const resumed = await engine.resumeDueTimers(organizationId, new Date(Date.now() + 2 * 60_000));
      expect(resumed).toBe(1);
      const after = await db.uow.getRepository(WorkflowInstance).findOneByOrFail({ id: started.id });
      expect(after.status).toBe(WorkflowInstanceStatus.COMPLETED);
      expect(after.result).toBe('Hecho');
      expect((await transitions(started.id)).map((t) => t.kind)).toEqual(['started', 'timer_set', 'timer_fired', 'completed']);

      // A second sweep finds nothing: the instance is done, not parked again.
      expect(await engine.resumeDueTimers(organizationId, new Date(Date.now() + 10 * 60_000))).toBe(0);
    }));

  it('serialises concurrent completions: one wins, the other gets a conflict, the flow advances once', () =>
    db.asTenant(organizationId, async () => {
      const definition = await publish({
        nodes: [
          { id: 's', type: WorkflowNodeType.START },
          { id: 't', type: WorkflowNodeType.APPROVAL, name: 'Aprobar', config: { assigneeUserId: USER } },
          { id: 'x', type: WorkflowNodeType.ACTION, config: { action: 'flaky' } },
          { id: 'ok', type: WorkflowNodeType.END, name: 'Aprobado' },
          { id: 'ko', type: WorkflowNodeType.END, name: 'Rechazado' },
        ],
        edges: [
          { id: '1', from: 's', to: 't' },
          { id: '2', from: 't', to: 'ok', outcome: 'approve' },
          { id: '3', from: 't', to: 'ko', outcome: 'reject' },
        ],
      });
      const instance = await engine.start(definition, {}, organizationId);
      const [task] = await db.uow.getRepository(WorkflowTask).findBy({ instanceId: instance.id });
      expect(task.status).toBe(WorkflowTaskStatus.OPEN);
      expect(task.commentRequiredFor).toEqual(['reject']);

      const actor = { userId: USER, roleIds: [] };
      // Two requests, so two units of work on two connections: one waits on the other's lock.
      const complete = () =>
        db.asTenant(organizationId, () => engine.completeTask(task.id, organizationId, { outcome: 'approve' }, actor));
      const results = await Promise.allSettled([complete(), complete()]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
      expect(rejected.reason.getStatus()).toBe(409);

      const kinds = (await transitions(instance.id)).map((t) => t.kind);
      expect(kinds.filter((k) => k === 'task_completed')).toHaveLength(1);
      const after = await db.uow.getRepository(WorkflowInstance).findOneByOrFail({ id: instance.id });
      expect(after.status).toBe(WorkflowInstanceStatus.COMPLETED);
      expect(after.result).toBe('Aprobado');
    }));

  it('refuses a rejection without a comment, a stranger, and an unknown outcome', () =>
    db.asTenant(organizationId, async () => {
      const definition = await publish({
        nodes: [
          { id: 's', type: WorkflowNodeType.START },
          { id: 't', type: WorkflowNodeType.APPROVAL, config: { assigneeUserId: USER } },
          { id: 'e', type: WorkflowNodeType.END },
        ],
        edges: [
          { id: '1', from: 's', to: 't' },
          { id: '2', from: 't', to: 'e', default: true },
        ],
      });
      const instance = await engine.start(definition, {}, organizationId);
      const [task] = await db.uow.getRepository(WorkflowTask).findBy({ instanceId: instance.id });
      await expect(engine.completeTask(task.id, organizationId, { outcome: 'reject' }, { userId: USER, roleIds: [] })).rejects.toMatchObject({
        messageKey: 'workflow_engine.comment_required',
      });
      await expect(
        engine.completeTask(task.id, organizationId, { outcome: 'approve' }, { userId: '99999999-9999-4999-8999-999999999999', roleIds: [] }),
      ).rejects.toMatchObject({ messageKey: 'workflow_engine.not_your_task' });
      await expect(engine.completeTask(task.id, organizationId, { outcome: 'maybe' }, { userId: USER, roleIds: [] })).rejects.toMatchObject({
        messageKey: 'workflow_engine.invalid_outcome',
      });
      const done = await engine.completeTask(task.id, organizationId, { outcome: 'reject', comment: 'Precio fuera de política' }, { userId: USER, roleIds: [] });
      expect(done.status).toBe(WorkflowInstanceStatus.COMPLETED);
      expect(done.context['lastComment']).toBe('Precio fuera de política');
    }));

  it('keeps whoever started the process from deciding a step that excludes them, role or not', () =>
    db.asTenant(organizationId, async () => {
      const ROLE = '22222222-2222-4222-8222-222222222222';
      const OTHER = '33333333-3333-4333-8333-333333333333';
      const definition = await publish({
        nodes: [
          { id: 's', type: WorkflowNodeType.START },
          { id: 't', type: WorkflowNodeType.APPROVAL, name: 'Aprobar', config: { assigneeRoleId: ROLE, excludeStarter: true } },
          { id: 'e', type: WorkflowNodeType.END },
        ],
        edges: [
          { id: '1', from: 's', to: 't' },
          { id: '2', from: 't', to: 'e', default: true },
        ],
      });
      const instance = await engine.start(definition, { startedByUserId: USER }, organizationId);
      const [task] = await db.uow.getRepository(WorkflowTask).findBy({ instanceId: instance.id });
      expect(task.excludedUserId).toBe(USER);

      await expect(engine.completeTask(task.id, organizationId, { outcome: 'approve' }, { userId: USER, roleIds: [ROLE] })).rejects.toMatchObject({
        messageKey: 'workflow_engine.own_request',
      });
      const done = await engine.completeTask(task.id, organizationId, { outcome: 'approve' }, { userId: OTHER, roleIds: [ROLE] });
      expect(done.status).toBe(WorkflowInstanceStatus.COMPLETED);
    }));

  it('marks a run FAILED on an action error and resumes it from that step on retry', () =>
    db.asTenant(organizationId, async () => {
      failNext = true;
      const definition = await publish({
        nodes: [
          { id: 's', type: WorkflowNodeType.START },
          { id: 'x', type: WorkflowNodeType.ACTION, name: 'Llamar ERP', config: { action: 'flaky' } },
          { id: 'e', type: WorkflowNodeType.END, name: 'Fin' },
        ],
        edges: [
          { id: '1', from: 's', to: 'x' },
          { id: '2', from: 'x', to: 'e' },
        ],
      });
      const failed = await engine.start(definition, {}, organizationId);
      expect(failed.status).toBe(WorkflowInstanceStatus.FAILED);
      expect(failed.error).toContain('downstream unavailable');
      expect(failed.tokens[0].nodeId).toBe('x');

      const retried = await engine.retry(failed.id, organizationId, USER);
      expect(retried.status).toBe(WorkflowInstanceStatus.COMPLETED);
      expect(retried.context['flaky']).toBe('ok');
    }));

  it('never sends an error outcome down the success connection (QA C-04)', () =>
    db.asTenant(organizationId, async () => {
      const definition = await publish({
        nodes: [
          { id: 's', type: WorkflowNodeType.START },
          { id: 'w', type: WorkflowNodeType.ACTION, name: 'Llamar', config: { action: 'always_error' } },
          { id: 'e', type: WorkflowNodeType.END, name: 'Correcto' },
        ],
        edges: [
          { id: '1', from: 's', to: 'w' },
          { id: '2', from: 'w', to: 'e', outcome: 'ok' },
        ],
      });
      const run = await engine.start(definition, {}, organizationId);
      expect(run.status).toBe(WorkflowInstanceStatus.FAILED);
      expect(run.error).toBe('workflow_engine.runtime.no_exit');
      expect(run.result).toBeNull();
      const action = (await transitions(run.id)).find((t) => t.kind === 'action');
      expect(action?.detail).toMatchObject({ outcome: 'error', failed: true, summaryKey: 'workflow_engine.webhook_result.private_address' });
    }));

  it('cancels with a reason, closing the open tasks', () =>
    db.asTenant(organizationId, async () => {
      const definition = await publish({
        nodes: [
          { id: 's', type: WorkflowNodeType.START },
          { id: 't', type: WorkflowNodeType.TASK, config: { assigneeUserId: USER } },
          { id: 'e', type: WorkflowNodeType.END },
        ],
        edges: [
          { id: '1', from: 's', to: 't' },
          { id: '2', from: 't', to: 'e' },
        ],
      });
      const instance = await engine.start(definition, {}, organizationId);
      await expect(engine.cancel(instance.id, organizationId, USER, ' ')).rejects.toMatchObject({ messageKey: 'workflow_engine.cancel_reason_required' });
      const cancelled = await engine.cancel(instance.id, organizationId, USER, 'Pedido duplicado');
      expect(cancelled.status).toBe(WorkflowInstanceStatus.CANCELLED);
      expect(cancelled.cancelReason).toBe('Pedido duplicado');
      const tasks = await db.uow.getRepository(WorkflowTask).findBy({ instanceId: instance.id });
      expect(tasks.every((task) => task.status === WorkflowTaskStatus.CANCELLED)).toBe(true);
      expect(notifier.taskClosed).toHaveBeenCalled();
    }));

  it('escalates an overdue task once', () =>
    db.asTenant(organizationId, async () => {
      const definition = await publish({
        nodes: [
          { id: 's', type: WorkflowNodeType.START },
          { id: 't', type: WorkflowNodeType.TASK, config: { assigneeUserId: USER, dueInHours: 1 } },
          { id: 'e', type: WorkflowNodeType.END },
        ],
        edges: [
          { id: '1', from: 's', to: 't' },
          { id: '2', from: 't', to: 'e' },
        ],
      });
      await engine.start(definition, {}, organizationId);
      const later = new Date(Date.now() + 2 * 3600_000);
      expect(await engine.escalateOverdue(organizationId, later)).toBeGreaterThanOrEqual(1);
      expect(await engine.escalateOverdue(organizationId, later)).toBe(0);
      expect(notifier.taskOverdue).toHaveBeenCalled();
    }));

  /**
   * Someone cancelling holds the process and goes for its tasks: whoever else waits must hold none.
   * The other session is a second connection of its own, holding the process row as a cancellation
   * does; the engine runs in the company's unit of work, as the application runs it.
   */
  describe('while somebody else holds the process', () => {
    const inHand = (work: (task: WorkflowTask, holdTask: () => Promise<unknown>, release: () => Promise<void>) => Promise<void>) =>
      db.asTenant(organizationId, async () => {
        const definition = await publish({
          nodes: [
            { id: 's', type: WorkflowNodeType.START },
            { id: 't', type: WorkflowNodeType.TASK, config: { assigneeUserId: USER, dueInHours: 1 } },
            { id: 'e', type: WorkflowNodeType.END },
          ],
          edges: [
            { id: '1', from: 's', to: 't' },
            { id: '2', from: 't', to: 'e' },
          ],
        });
        const instance = await engine.start(definition, {}, organizationId);
        const task = await db.uow.getRepository(WorkflowTask).findOneByOrFail({ instanceId: instance.id });
        const other = db.admin.createQueryRunner();
        await other.startTransaction();
        try {
          await other.query(`SELECT 1 FROM workflow_instances WHERE id = $1 FOR UPDATE`, [instance.id]);
          await work(
            task,
            () => other.query(`SELECT id FROM workflow_tasks WHERE id = $1 FOR UPDATE NOWAIT`, [task.id]),
            () => other.commitTransaction(),
          );
        } finally {
          if (other.isTransactionActive) await other.rollbackTransaction();
          await other.release();
        }
      });
    const halfASecond = () => new Promise((resolve) => setTimeout(() => resolve('waiting'), 500));

    it('a decision waits without holding the task, and goes on afterwards', () =>
      inHand(async (task, holdTask, release) => {
        const [outcome] = task.outcomes;
        const decision = engine.completeTask(task.id, organizationId, { outcome }, { userId: USER, roleIds: [] });
        expect(await Promise.race([decision, halfASecond()])).toBe('waiting');
        await expect(holdTask()).resolves.toEqual([{ id: task.id }]);
        await release();
        expect((await decision).status).toBe(WorkflowInstanceStatus.COMPLETED);
      }));

    it('a reminder leaves the task for the next round', () =>
      inHand(async (task, holdTask, release) => {
        const later = new Date(Date.now() + 2 * 3600_000);
        const sweep = engine.escalateOverdue(organizationId, later);
        expect(await Promise.race([sweep, halfASecond()])).not.toBe('waiting');
        await expect(holdTask()).resolves.toEqual([{ id: task.id }]);
        await release();
        expect(await engine.escalateOverdue(organizationId, later)).toBe(1);
      }));
  });
});
