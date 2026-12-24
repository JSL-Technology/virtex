import type { DataSource } from 'typeorm';
import { afterCommitOf } from '../../shared/after-commit/after-commit.testing';
import { WorkflowDefinition } from '../entities/workflow-definition.entity';
import { WorkflowInstance } from '../entities/workflow-instance.entity';
import { WorkflowActionRegistry } from '../workflow-action.registry';
import { WorkflowDefinitionsService } from '../workflow-definitions.service';
import type { WorkflowDirectoryService } from '../workflow-directory.service';
import { WorkflowEngineService } from '../workflow-engine.service';
import type { WorkflowNotifier } from '../workflow-notifier.service';

export interface TestWorkflowEngine {
  engine: WorkflowEngineService;
  definitions: WorkflowDefinitionsService;
}

const SILENT: Pick<WorkflowNotifier, 'taskCreated' | 'taskClosed' | 'taskOverdue' | 'instanceFailed'> = {
  taskCreated: async () => undefined,
  taskClosed: async () => undefined,
  taskOverdue: async () => undefined,
  instanceFailed: async () => undefined,
};

/**
 * The real workflow engine over a test database, for the suites of the modules that run a process of
 * their own on it (approvals). It knows no action, and tells nobody unless given whom to tell.
 */
export function workflowEngineFor(dataSource: DataSource, notifier: Partial<typeof SILENT> = {}): TestWorkflowEngine {
  const actions = new WorkflowActionRegistry();
  return {
    engine: new WorkflowEngineService(dataSource, actions, { ...SILENT, ...notifier } as WorkflowNotifier, afterCommitOf(dataSource)),
    definitions: new WorkflowDefinitionsService(
      dataSource.getRepository(WorkflowDefinition),
      dataSource.getRepository(WorkflowInstance),
      dataSource,
      actions,
      {} as WorkflowDirectoryService,
    ),
  };
}
