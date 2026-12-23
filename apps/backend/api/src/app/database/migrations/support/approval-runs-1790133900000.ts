import { randomUUID } from 'node:crypto';

/**
 * How a request of the former approval engine reads as a run of the workflow engine.
 *
 * Frozen with its migration: it does not import the live compiler, because the shape written here
 * has to stay the one that was current on the day of the change. `WorkflowsService` uses it too, for
 * the requests the previous version writes while it can still be gone back to; both leave together.
 */

export const APPROVAL_OWNER = 'approval_policy';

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

/** A migration's `QueryRunner` or a request's `EntityManager`. */
interface Sql {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the shape is each statement's own
  query(text: string, parameters?: unknown[]): Promise<any>;
}

/**
 * Writes the run of every request that has none.
 *
 * The definition written for each policy is archived: a reconstruction of the past, from which
 * nothing new starts. A pending request whose policy has no steps left could not be decided by anybody
 * before either: it stays without a run, `onUndecidable` hears of it, and the rest go on.
 */
export async function giveRequestsTheirRun(
  q: Sql,
  scope: { organizationId?: string; onUndecidable: (error: Error) => void },
): Promise<void> {
  const rows: Array<Omit<LegacyRequest, 'amount'> & { amount: string }> = await q.query(
    `SELECT r."id", r."organization_id" AS "organizationId", r."documentId", r."documentType", r."status",
            r."currentStep", r."policyId", r."requested_by_user_id" AS "requestedByUserId", r."amount",
            COALESCE(r."approvedAt", r."rejected_at") AS "resolvedAt"
       FROM "approval_requests" r
      WHERE r."instance_id" IS NULL AND ($1::uuid IS NULL OR r."organization_id" = $1)
      ORDER BY r."policyId", r."id" FOR UPDATE`,
    [scope.organizationId ?? null],
  );
  if (rows.length === 0) return;
  const requests = rows.map((row): LegacyRequest => ({ ...row, amount: Number(row.amount) }));

  const decisions: LegacyDecision[] = await q.query(
    `SELECT "request_id" AS "requestId", "step_order" AS "stepOrder", "role_id" AS "roleId",
            "actor_user_id" AS "actorUserId", "decision", "comment", "created_at" AS "createdAt"
       FROM "approval_step_actions" WHERE "request_id" = ANY($1::uuid[]) ORDER BY "created_at"`,
    [requests.map(({ id }) => id)],
  );
  const policies = [...new Set(requests.map(({ policyId }) => policyId))];
  const steps: Array<{ policyId: string; order: number; minAmount: string; roleId: string }> = await q.query(
    `SELECT "policyId", "order", "minAmount", "roleId" FROM "approval_policy_steps" WHERE "policyId" = ANY($1::uuid[])`,
    [policies],
  );
  const names: Array<{ id: string; name: string }> = await q.query(`SELECT "id", "name" FROM "approval_policies" WHERE "id" = ANY($1::uuid[])`, [policies]);
  const nameOf = new Map(names.map((policy) => [policy.id, policy.name]));
  const now = new Date();

  for (const policyId of policies) {
    const own = requests.filter((request) => request.policyId === policyId);
    const ids = new Set(own.map((request) => request.id));
    const taken = decisions.filter((decision) => ids.has(decision.requestId));
    const policy: LegacyStep[] = steps
      .filter((step) => step.policyId === policyId)
      .map((step) => ({ order: step.order, minAmount: Number(step.minAmount), roleId: step.roleId }));

    const runs = own.flatMap((request) => {
      try {
        return [{ request, run: runOf(request, taken.filter((row) => row.requestId === request.id), policy, now) }];
      } catch (error) {
        scope.onUndecidable(error as Error);
        return [];
      }
    });
    if (runs.length === 0) continue;

    const { organizationId, documentType } = own[0];
    const definition = {
      id: randomUUID(),
      key: `approval-policy:${policyId}`,
      name: nameOf.get(policyId) ?? documentType,
      graph: policyGraph(stepsEverUsed(policy, taken)),
    };
    // The lock `WorkflowDefinitionsService.ensureManaged` publishes under: both number versions.
    await q.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`workflow-definition:${organizationId}:${definition.key}`]);
    const [{ version }]: Array<{ version: number }> = await q.query(
      `SELECT COALESCE(max("version"), 0) + 1 AS "version" FROM "workflow_definitions" WHERE "organization_id" = $1 AND "key" = $2`,
      [organizationId, definition.key],
    );
    await q.query(
      `INSERT INTO "workflow_definitions"
         ("id", "organization_id", "key", "name", "version", "status", "graph", "trigger", "managed_by", "published_at")
       VALUES ($1, $2, $3, $4, $5, 'ARCHIVED', $6, '{"mode":"manual"}', $7, $8)`,
      [definition.id, organizationId, definition.key, definition.name, version, JSON.stringify(definition.graph), APPROVAL_OWNER, now],
    );
    for (const { request, run } of runs) await writeRun(q, { id: definition.id, version }, request, run);
  }
}

async function writeRun(q: Sql, definition: { id: string; version: number }, request: LegacyRequest, run: ApprovalRun): Promise<void> {
  const instanceId = randomUUID();
  await q.query(
    `INSERT INTO "workflow_instances"
       ("id", "organization_id", "definition_id", "definition_version", "status", "context", "tokens", "subject",
        "started_by_user_id", "result", "completed_at", "created_at")
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      instanceId,
      request.organizationId,
      definition.id,
      definition.version,
      run.status,
      JSON.stringify(run.context),
      JSON.stringify(run.tokens),
      JSON.stringify({ type: request.documentType.toLowerCase(), id: request.documentId }),
      request.requestedByUserId,
      run.result,
      run.completedAt,
      run.startedAt,
    ],
  );
  const record = (kind: 'started' | 'task_completed', nodeId: string, actorUserId: string | null, detail: Record<string, unknown>, at: Date) =>
    q.query(
      `INSERT INTO "workflow_transitions" ("organization_id", "instance_id", "kind", "${kind === 'started' ? 'to_node_id' : 'from_node_id'}", "actor_user_id", "detail", "created_at")
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [request.organizationId, instanceId, kind, nodeId, actorUserId, JSON.stringify(detail), at],
    );

  await record('started', 'start', request.requestedByUserId, { definitionVersion: definition.version }, run.startedAt);
  for (const task of run.tasks) {
    const taskId = randomUUID();
    await q.query(
      `INSERT INTO "workflow_tasks"
         ("id", "organization_id", "instance_id", "node_id", "token_id", "name", "node_type", "assignee_role_id",
          "excluded_user_id", "outcomes", "comment_required_for", "status", "outcome", "completed_by_user_id",
          "completed_at", "comment", "created_at")
       VALUES ($1, $2, $3, $4, $5, $4, 'approval', $6, $7, '["approve","reject"]', '["reject"]', $8, $9, $10, $11, $12, $13)`,
      [
        taskId,
        request.organizationId,
        instanceId,
        task.nodeId,
        task.tokenId,
        task.roleId,
        request.requestedByUserId,
        task.status,
        task.outcome,
        task.actorUserId,
        task.status === 'COMPLETED' ? task.at : null,
        task.comment,
        task.at,
      ],
    );
    if (task.status === 'COMPLETED') {
      const detail = { taskId, nodeName: task.nodeId, outcome: task.outcome, comment: task.comment };
      await record('task_completed', task.nodeId, task.actorUserId, detail, task.at);
    }
  }
  await q.query(`UPDATE "approval_requests" SET "instance_id" = $1 WHERE "id" = $2`, [instanceId, request.id]);
}
