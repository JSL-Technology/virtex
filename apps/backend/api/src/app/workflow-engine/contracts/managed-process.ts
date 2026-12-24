/**
 * What a module needs to run a process of its own on the engine, in its own transaction.
 *
 * The owner publishes the graph with `WorkflowDefinitionsService.ensureManaged`, starts a run with
 * `WorkflowEngineService.startWithin`, and decides its steps with `completeTaskWithin`. The engine
 * keeps the path, the locks, who may act and the record; the owner says what the outcome does and
 * tells people about it once its transaction commits.
 */
export { WorkflowEngineService, whyCannotAct } from '../workflow-engine.service';
export type { TaskActor } from '../workflow-engine.service';
export { WorkflowDefinitionsService } from '../workflow-definitions.service';
export type { ManagedDefinitionSpec } from '../workflow-definitions.service';
export { WorkflowInstanceStatus } from '../entities/workflow-instance.entity';
export type { WorkflowInstance } from '../entities/workflow-instance.entity';
export type { WorkflowTask } from '../entities/workflow-task.entity';
export { WorkflowNodeType } from './workflow-graph';
export type { WorkflowGraph, WorkflowGraphEdge, WorkflowGraphNode, WorkflowPredicate } from './workflow-graph';
export { evaluatePredicate } from './workflow-predicate';
