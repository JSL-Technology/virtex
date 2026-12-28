import { DataSource } from 'typeorm';
import { WorkflowDefinitionStatus, WorkflowInstanceStatus, WorkflowNodeType, WorkflowVariable } from '@virtex/shared/types';
import {
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openTestDataSource,
} from '../common/database/testing/integration-db';
import type { ApprovalViewer } from '../contracts/approvals/approval-source.contract';
import { ApprovalSourceRegistry } from '../contracts/approvals/approval-source.registry';
import { BUSINESS_EVENTS } from '../contracts/business-events/business-events.contract';
import { WorkflowNodeConfig, WorkflowTrigger } from './contracts/workflow-graph';
import { WorkflowDefinition } from './entities/workflow-definition.entity';
import { WorkflowInstance } from './entities/workflow-instance.entity';
import { WorkflowTask } from './entities/workflow-task.entity';
import { eventDefinition } from './events/workflow-event.catalogue';
import { WorkflowActionRegistry } from './workflow-action.registry';
import { WorkflowEngineApprovalSource } from './workflow-approval.source';
import { WorkflowDirectoryService } from './workflow-directory.service';
import { WorkflowEngineService } from './workflow-engine.service';
import { WorkflowNotifier } from './workflow-notifier.service';
import { WorkflowTasksService } from './workflow-tasks.service';

const APPROVER = '11111111-1111-4111-8111-111111111111';

/**
 * What the approvals centre says of a process of the company's own, and what its two buttons do.
 *
 * Both were guessed. The amount was the first number whose name contained «total», so a trip of twelve
 * days showed 12 where its cost was 185,000; and «Approve» on a step that answers in other words took
 * the first of them, whatever it meant (audit of 28-dic-2026, SD-06).
 */
describeWithDb('the approvals centre and the processes a company designs (integration)', () => {
  let dataSource: DataSource;
  let organizationId: string;
  let engine: WorkflowEngineService;
  let source: WorkflowEngineApprovalSource;
  let viewer: ApprovalViewer;

  beforeAll(async () => {
    dataSource = await openTestDataSource();
    organizationId = await createTestOrganization(dataSource, 'Approvals of processes');
    const notifier = { taskCreated: jest.fn(), taskClosed: jest.fn(), taskOverdue: jest.fn(), instanceFailed: jest.fn() };
    engine = new WorkflowEngineService(dataSource, new WorkflowActionRegistry(), notifier as unknown as WorkflowNotifier);
    const directory = { names: async () => new Map<string, string>() } as unknown as WorkflowDirectoryService;
    const tasks = new WorkflowTasksService(
      dataSource.getRepository(WorkflowTask),
      dataSource.getRepository(WorkflowInstance),
      dataSource.getRepository(WorkflowDefinition),
      engine,
      directory,
    );
    source = new WorkflowEngineApprovalSource(new ApprovalSourceRegistry(), tasks);
    viewer = { userId: APPROVER, organizationId, permissions: [source.decidePermission], roleIds: [] };
  });

  afterAll(() => dropTestOrganization(dataSource, organizationId));

  /** A process of one approval, with the data it carries. Its answers lead to «Sí» and «No». */
  async function start(
    { variables = [], step = {}, trigger = { mode: 'manual' } }: { variables?: WorkflowVariable[]; step?: WorkflowNodeConfig; trigger?: WorkflowTrigger },
    context: Record<string, unknown> = {},
  ): Promise<{ instanceId: string; taskId: string }> {
    const [yes, no] = step.outcomes ?? ['approve', 'reject'];
    const definitions = dataSource.getRepository(WorkflowDefinition);
    const definition = await definitions.save(
      definitions.create({
        organizationId,
        key: `k-${Math.random().toString(36).slice(2, 10)}`,
        name: 'Autorizar un viaje',
        version: 1,
        status: WorkflowDefinitionStatus.PUBLISHED,
        trigger,
        graph: {
          variables,
          nodes: [
            { id: 's', type: WorkflowNodeType.START },
            { id: 'a', type: WorkflowNodeType.APPROVAL, name: 'Autorizar', config: { assigneeUserId: APPROVER, ...step } },
            { id: 'y', type: WorkflowNodeType.END, name: yes },
            { id: 'n', type: WorkflowNodeType.END, name: no },
          ],
          edges: [
            { id: '1', from: 's', to: 'a' },
            { id: '2', from: 'a', to: 'y', outcome: yes },
            { id: '3', from: 'a', to: 'n', outcome: no },
          ],
        },
      }),
    );
    const { id: instanceId } = await engine.start(definition, { context }, organizationId);
    const { id: taskId } = await dataSource.getRepository(WorkflowTask).findOneByOrFail({ instanceId });
    return { instanceId, taskId };
  }

  const pending = async (taskId: string) => (await source.pendingFor(viewer)).find((item) => item.id === taskId);
  const resultOf = async (id: string) => {
    const { status, result } = await dataSource.getRepository(WorkflowInstance).findOneByOrFail({ id });
    return { status, result };
  };

  describe('the amount', () => {
    it('is the one the author of the process says is decided, in its own currency', async () => {
      const { taskId } = await start(
        {
          variables: [
            { name: 'totalDias', label: 'Días', type: 'number' },
            { name: 'anticipo', label: 'Anticipo', type: 'amount' },
            { name: 'costoDelViaje', label: 'Costo del viaje', type: 'amount', currencyVariable: 'moneda', decisionAmount: true },
            { name: 'moneda', label: 'Moneda', type: 'currency' },
          ],
        },
        { totalDias: 12, anticipo: 500, costoDelViaje: 3200.5, moneda: 'USD' },
      );
      expect(await pending(taskId)).toMatchObject({ amount: 3200.5, currencyCode: 'USD' });
    });

    it('is in the currency of the company when the process states none', async () => {
      const { taskId } = await start({ variables: [{ name: 'costo', type: 'amount', decisionAmount: true }] }, { costo: 185_000 });
      expect(await pending(taskId)).toMatchObject({ amount: 185_000, currencyCode: null });
    });

    it('is the total of the document when its event started the process, declared or not', async () => {
      const bill = { billId: 'b-1', billNumber: 'F-1', supplierId: 's-1', supplierName: 'QA Proveedor', total: 1500, currencyCode: 'EUR' };
      const event = eventDefinition(BUSINESS_EVENTS.VENDOR_BILL_POSTED.name)!;
      const { context } = event.start({ ...bill, journalEntryId: null, organizationId, actorUserId: null } as never);
      const { taskId } = await start({ trigger: { mode: 'event', event: event.key } }, context);
      expect(await pending(taskId)).toMatchObject({ amount: 1500, currencyCode: 'EUR' });
    });

    it('is not guessed: a number is not money because of its name', async () => {
      const { taskId } = await start({ variables: [{ name: 'totalDias', type: 'number' }] }, { totalDias: 12 });
      expect(await pending(taskId)).toMatchObject({ amount: null, currencyCode: null });
    });
  });

  describe('the answer', () => {
    it('is given from the centre when the step answers with approve and reject', async () => {
      const { instanceId, taskId } = await start({});
      expect(await pending(taskId)).toMatchObject({ canDecide: true, blockedReasonKey: null });
      await source.approve(taskId, viewer);
      expect(await resultOf(instanceId)).toEqual({ status: WorkflowInstanceStatus.COMPLETED, result: 'approve' });
    });

    it('is given on the step when it answers in other words: no button decides which of them means yes', async () => {
      const { instanceId, taskId } = await start({ step: { outcomes: ['denegar', 'autorizar'] } });
      expect(await pending(taskId)).toMatchObject({ canDecide: false, blockedReasonKey: 'approvals.blocked.answered_on_the_step' });
      await expect(source.approve(taskId, viewer)).rejects.toMatchObject({ messageKey: 'approvals.blocked.answered_on_the_step' });
      await expect(source.reject(taskId, viewer, 'Sin presupuesto')).rejects.toMatchObject({ messageKey: 'approvals.blocked.answered_on_the_step' });
      expect(await resultOf(instanceId)).toEqual({ status: WorkflowInstanceStatus.RUNNING, result: null });
    });

    it('is given on the step when it asks for something else besides', async () => {
      const { taskId } = await start({ step: { form: [{ name: 'autorizado', type: 'amount', required: true }] } });
      expect(await pending(taskId)).toMatchObject({ canDecide: false, blockedReasonKey: 'approvals.blocked.answered_on_the_step' });
    });
  });
});
