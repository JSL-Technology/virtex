import { WorkflowNodeType } from '@virtex/shared/types';
import { roundAmount } from '../common/money';
import {
  WorkflowGraph,
  WorkflowGraphEdge,
  WorkflowGraphNode,
  WorkflowPredicate,
  evaluatePredicate,
} from '../workflow-engine/contracts/managed-process';

/** One step of a policy, as configured: the role that decides from an amount up. */
export interface PolicyStep {
  order: number;
  minAmount: number;
  roleId: string;
}

/** Who owns the processes compiled here, in `workflow_definitions.managed_by`. */
export const APPROVAL_POLICY_OWNER = 'approval_policy';

export const approvalPolicyKey = (policyId: string): `${string}:${string}` => `approval-policy:${policyId}`;

const APPROVED = 'approved';
const REJECTED = 'rejected';

const stepNode = (step: PolicyStep): string => `step-${step.order}`;

/** The policy step a node of the graph stands for. */
export function stepOrderOf(nodeId: string): number | null {
  const match = /^step-(\d+)$/.exec(nodeId);
  return match ? Number(match[1]) : null;
}

/** The variables a run of the graph starts with. The amount is compared to the cent, never beyond. */
export function approvalContext(amount: number): { amount: number } {
  return { amount: roundAmount(amount) };
}

const applies = (step: PolicyStep): WorkflowPredicate => ({ var: 'amount', op: 'gte', value: Number(step.minAmount) });

const inOrder = (steps: readonly PolicyStep[]): PolicyStep[] => [...steps].sort((a, b) => a.order - b.order);

/**
 * The steps a document of this amount goes through, in the order the tenant configured. The same
 * predicate the graph's gateways evaluate, so what the screen announces is what the run does.
 */
export function applicableSteps<T extends PolicyStep>(steps: readonly T[], amount: number): T[] {
  return (inOrder(steps) as T[]).filter((step) => evaluatePredicate(applies(step), approvalContext(amount)));
}

/**
 * An approval policy as a process of the workflow engine.
 *
 * The policy screen keeps its form —a list of roles with a threshold— and this is the only place
 * that knows how it runs: before each step with a threshold, a gateway that skips it when the
 * amount does not reach; each step an approval of its role, from which whoever raised the document
 * is excluded; a rejection at any step ends the run.
 */
export function compileApprovalPolicy(steps: readonly PolicyStep[]): WorkflowGraph {
  const nodes: WorkflowGraphNode[] = [{ id: 'start', type: WorkflowNodeType.START }];
  const edges: WorkflowGraphEdge[] = [];
  const connect = (from: string, to: string, extra: Partial<WorkflowGraphEdge> = {}) =>
    edges.push({ id: `${from}-${to}`, from, to, ...extra });

  const chain = inOrder(steps);
  /** Where the flow enters a step: its gateway when it has a threshold, else the step itself. */
  const entry = (index: number): string => {
    const step = chain[index];
    if (!step) return APPROVED;
    return Number(step.minAmount) > 0 ? `gate-${step.order}` : stepNode(step);
  };

  connect('start', entry(0));
  chain.forEach((step, index) => {
    const next = entry(index + 1);
    if (entry(index) !== stepNode(step)) {
      const gate = entry(index);
      nodes.push({ id: gate, type: WorkflowNodeType.CONDITION });
      connect(gate, stepNode(step), { condition: applies(step) });
      connect(gate, next, { default: true });
    }
    nodes.push({
      id: stepNode(step),
      type: WorkflowNodeType.APPROVAL,
      name: stepNode(step),
      config: { assigneeRoleId: step.roleId, excludeStarter: true },
    });
    connect(stepNode(step), next, { outcome: 'approve' });
    connect(stepNode(step), REJECTED, { outcome: 'reject' });
  });
  nodes.push({ id: APPROVED, type: WorkflowNodeType.END, name: APPROVED }, { id: REJECTED, type: WorkflowNodeType.END, name: REJECTED });

  return { nodes, edges, variables: [{ name: 'amount', type: 'number', required: true }] };
}
