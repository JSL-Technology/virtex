import { randomUUID } from 'node:crypto';

/**
 * How a request of the former approval engine reads as a run of the workflow engine.
 *
 * Frozen with its migration: it does not import the live compiler, because the shape written here
 * has to stay the one that was current on the day of the change.
 */

export interface LegacyStep {
  order: number;
  minAmount: number;
  roleId: string | null;
}

export interface LegacyDecision {
  requestId: string;
  stepOrder: number;
  roleId: string | null;
  actorUserId: string;
  decision: 'APPROVED' | 'REJECTED';
  comment: string | null;
  createdAt: Date;
}

export interface LegacyRequest {
  id: string;
  organizationId: string;
  documentId: string;
  documentType: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  currentStep: number;
  policyId: string;
  requestedByUserId: string | null;
  amount: number;
  resolvedAt: Date | null;
}

interface Task {
  nodeId: string;
  tokenId: string;
  roleId: string | null;
  status: 'OPEN' | 'COMPLETED';
  outcome: 'approve' | 'reject' | null;
  actorUserId: string | null;
  comment: string | null;
  at: Date;
}

export interface ApprovalRun {
  status: 'RUNNING' | 'COMPLETED';
  result: 'approved' | 'rejected' | null;
  context: Record<string, unknown>;
  tokens: Array<Record<string, unknown>>;
  tasks: Task[];
  startedAt: Date;
  completedAt: Date | null;
}

const byOrder = <T extends { order: number }>(steps: readonly T[]): T[] => [...steps].sort((a, b) => a.order - b.order);

/** The policy's steps, plus the ones its past decisions were taken on and the policy no longer has. */
export function stepsEverUsed(policy: readonly LegacyStep[], decisions: readonly LegacyDecision[]): LegacyStep[] {
  const steps = new Map(policy.map((step) => [step.order, step]));
  for (const decision of decisions) {
    if (!steps.has(decision.stepOrder)) {
      steps.set(decision.stepOrder, { order: decision.stepOrder, minAmount: 0, roleId: decision.roleId });
    }
  }
  return byOrder([...steps.values()]);
}

/** The graph of those steps, as `compileApprovalPolicy` wrote it on the day of the migration. */
export function policyGraph(steps: readonly LegacyStep[]): Record<string, unknown> {
  const chain = byOrder(steps);
  const nodes: Array<Record<string, unknown>> = [{ id: 'start', type: 'start' }];
  const edges: Array<Record<string, unknown>> = [];
  const connect = (from: string, to: string, extra: Record<string, unknown> = {}) =>
    edges.push({ id: `${from}-${to}`, from, to, ...extra });
  const entry = (index: number): string => {
    const step = chain[index];
    if (!step) return 'approved';
    return step.minAmount > 0 ? `gate-${step.order}` : `step-${step.order}`;
  };

  connect('start', entry(0));
  chain.forEach((step, index) => {
    const own = `step-${step.order}`;
    const next = entry(index + 1);
    if (entry(index) !== own) {
      const gate = entry(index);
      nodes.push({ id: gate, type: 'condition' });
      connect(gate, own, { condition: { var: 'amount', op: 'gte', value: step.minAmount } });
      connect(gate, next, { default: true });
    }
    nodes.push({ id: own, type: 'approval', name: own, config: { ...(step.roleId ? { assigneeRoleId: step.roleId } : {}), excludeStarter: true } });
    connect(own, next, { outcome: 'approve' });
    connect(own, 'rejected', { outcome: 'reject' });
  });
  nodes.push({ id: 'approved', type: 'end', name: 'approved' }, { id: 'rejected', type: 'end', name: 'rejected' });
  return { nodes, edges, variables: [{ name: 'amount', type: 'number', required: true }] };
}

/**
 * The step a pending request waits on.
 *
 * Normally the one it was on. If the policy was edited meanwhile and that step is gone, nobody
 * could decide the request; it goes to the next step its amount reaches, or to the last one if
 * there is none after it. `null` only when the policy has no steps left.
 */
export function openStepOf(request: LegacyRequest, policy: readonly LegacyStep[]): LegacyStep | null {
  const chain = byOrder(policy);
  const same = chain.find((step) => step.order === request.currentStep);
  if (same) return same;
  const reached = chain.filter((step) => request.amount >= step.minAmount);
  return reached.find((step) => step.order > request.currentStep) ?? reached.at(-1) ?? chain[0] ?? null;
}

export function runOf(request: LegacyRequest, decisions: readonly LegacyDecision[], policy: readonly LegacyStep[], now: Date): ApprovalRun {
  const tokenId = randomUUID();
  const taken = [...decisions].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const tasks: Task[] = taken.map((decision) => ({
    nodeId: `step-${decision.stepOrder}`,
    tokenId,
    roleId: decision.roleId ?? policy.find((step) => step.order === decision.stepOrder)?.roleId ?? null,
    status: 'COMPLETED',
    outcome: decision.decision === 'REJECTED' ? 'reject' : 'approve',
    actorUserId: decision.actorUserId,
    comment: decision.comment,
    at: decision.createdAt,
  }));

  const context: Record<string, unknown> = { amount: request.amount };
  for (const task of tasks) {
    context[task.nodeId] = { outcome: task.outcome, comment: task.comment, by: task.actorUserId, at: task.at.toISOString() };
    Object.assign(context, { lastOutcome: task.outcome, lastComment: task.comment, lastActorUserId: task.actorUserId });
  }

  const startedAt = taken[0]?.createdAt ?? request.resolvedAt ?? now;
  if (request.status === 'PENDING') {
    const step = openStepOf(request, policy);
    if (!step) throw new Error(`approval_requests ${request.id}: its policy has no steps, so nobody could decide it`);
    const nodeId = `step-${step.order}`;
    tasks.push({ nodeId, tokenId, roleId: step.roleId, status: 'OPEN', outcome: null, actorUserId: null, comment: null, at: now });
    return {
      status: 'RUNNING',
      result: null,
      context,
      tokens: [{ id: tokenId, nodeId, state: 'waiting', waitKind: 'task' }],
      tasks,
      startedAt,
      completedAt: null,
    };
  }

  const result = request.status === 'APPROVED' ? 'approved' : 'rejected';
  return {
    status: 'COMPLETED',
    result,
    context,
    tokens: [{ id: tokenId, nodeId: result, state: 'done' }],
    tasks,
    startedAt,
    completedAt: request.resolvedAt ?? taken.at(-1)?.createdAt ?? now,
  };
}
