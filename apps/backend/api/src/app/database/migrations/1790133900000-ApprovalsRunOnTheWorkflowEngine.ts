import { createHash, randomUUID } from 'node:crypto';
import { MigrationInterface, QueryRunner } from 'typeorm';
import {
  LegacyDecision,
  LegacyRequest,
  LegacyStep,
  policyGraph,
  runOf,
  stepsEverUsed,
} from './support/approval-runs-1790133900000';

const OWNER = 'approval_policy';

/**
 * One engine for every process (audit 2026-12-18, R-24).
 *
 * The approvals of bills, entries and adjustments ran on an engine of their own, beside the
 * workflow engine: its own step cursor (`approval_requests."currentStep"`), its own record
 * (`approval_step_actions`). They run on the workflow engine now, so each request points at its run
 * and the two copies go.
 *
 * Nothing is lost. Every request becomes a run: its decisions are completed tasks with their author,
 * role, comment and hour, and a pending one waits on the step it was on. The definition written for
 * each policy is version 1, archived: a reconstruction for the past, from which nothing new starts.
 * The first request after the migration publishes the policy as it is then.
 */
export class ApprovalsRunOnTheWorkflowEngine1790133900000 implements MigrationInterface {
  name = 'ApprovalsRunOnTheWorkflowEngine1790133900000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "workflow_definitions" ADD COLUMN "managed_by" varchar(40)`);
    await q.query(`ALTER TABLE "workflow_tasks" ADD COLUMN "excluded_user_id" uuid`);
    await q.query(`ALTER TABLE "approval_requests" ADD COLUMN "instance_id" uuid`);

    await this.convert(q);

    await q.query(`ALTER TABLE "approval_requests" ALTER COLUMN "instance_id" SET NOT NULL`);
    await q.query(`CREATE UNIQUE INDEX "UQ_approval_requests_instance" ON "approval_requests" ("instance_id")`);
    await q.query(
      `ALTER TABLE "approval_requests" ADD CONSTRAINT "FK_approval_requests_instance"
         FOREIGN KEY ("instance_id") REFERENCES "workflow_instances"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    // Both tables carry a tenant: a request may not point at another company's run.
    await q.query(`SELECT virtex_install_same_tenant_guards()`);
    await q.query(`ALTER TABLE "approval_requests" DROP COLUMN "currentStep"`);
    await q.query(`DROP TABLE "approval_step_actions"`);
    await q.query(`DROP TYPE "approval_step_actions_decision_enum"`);
  }

  private async convert(q: QueryRunner): Promise<void> {
    const requests: Array<Omit<LegacyRequest, 'amount'> & { amount: string }> = await q.query(`
      SELECT r."id", r."organization_id" AS "organizationId", r."documentId", r."documentType", r."status",
             r."currentStep", r."policyId", r."requested_by_user_id" AS "requestedByUserId", r."amount",
             COALESCE(r."approvedAt", r."rejected_at") AS "resolvedAt"
        FROM "approval_requests" r ORDER BY r."policyId", r."id"`);
    if (requests.length === 0) return;

    const decisions: LegacyDecision[] = await q.query(`
      SELECT "request_id" AS "requestId", "step_order" AS "stepOrder", "role_id" AS "roleId",
             "actor_user_id" AS "actorUserId", "decision", "comment", "created_at" AS "createdAt"
        FROM "approval_step_actions" ORDER BY "created_at"`);
    const steps: Array<{ policyId: string; order: number; minAmount: string; roleId: string }> = await q.query(
      `SELECT "policyId", "order", "minAmount", "roleId" FROM "approval_policy_steps" WHERE "policyId" IS NOT NULL`,
    );
    const names: Array<{ id: string; name: string }> = await q.query(`SELECT "id", "name" FROM "approval_policies"`);
    const nameOf = new Map(names.map((policy) => [policy.id, policy.name]));
    const now = new Date();

    for (const policyId of new Set(requests.map((request) => request.policyId))) {
      const own = requests.filter((request) => request.policyId === policyId);
      const ids = new Set(own.map((request) => request.id));
      const taken = decisions.filter((decision) => ids.has(decision.requestId));
      const policy: LegacyStep[] = steps
        .filter((step) => step.policyId === policyId)
        .map((step) => ({ order: step.order, minAmount: Number(step.minAmount), roleId: step.roleId }));

      const definitionId = randomUUID();
      const { organizationId } = own[0];
      await q.query(
        `INSERT INTO "workflow_definitions"
           ("id", "organization_id", "key", "name", "version", "status", "graph", "trigger", "managed_by", "published_at")
         VALUES ($1, $2, $3, $4, 1, 'ARCHIVED', $5, '{"mode":"manual"}', $6, $7)`,
        [
          definitionId,
          organizationId,
          `approval-policy:${policyId}`,
          nameOf.get(policyId) ?? own[0].documentType,
          JSON.stringify(policyGraph(stepsEverUsed(policy, taken))),
          OWNER,
          now,
        ],
      );
      for (const raw of own) {
        const request: LegacyRequest = { ...raw, amount: Number(raw.amount) };
        await this.convertOne(q, definitionId, request, taken.filter((row) => row.requestId === raw.id), policy, now);
      }
    }
  }

  private async convertOne(
    q: QueryRunner,
    definitionId: string,
    request: LegacyRequest,
    decisions: LegacyDecision[],
    policy: LegacyStep[],
    now: Date,
  ): Promise<void> {
    const run = runOf(request, decisions, policy, now);
    const instanceId = randomUUID();
    await q.query(
      `INSERT INTO "workflow_instances"
         ("id", "organization_id", "definition_id", "definition_version", "status", "context", "tokens", "subject",
          "started_by_user_id", "result", "completed_at", "created_at")
       VALUES ($1, $2, $3, 1, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        instanceId,
        request.organizationId,
        definitionId,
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
    await this.record(q, request, instanceId, 'started', 'start', request.requestedByUserId, { definitionVersion: 1 }, run.startedAt);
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
        await this.record(q, request, instanceId, 'task_completed', task.nodeId, task.actorUserId, detail, task.at);
      }
    }
    await q.query(`UPDATE "approval_requests" SET "instance_id" = $1 WHERE "id" = $2`, [instanceId, request.id]);
  }

  private record(
    q: QueryRunner,
    request: LegacyRequest,
    instanceId: string,
    kind: string,
    nodeId: string,
    actorUserId: string | null,
    detail: Record<string, unknown>,
    at: Date,
  ): Promise<unknown> {
    const column = kind === 'started' ? 'to_node_id' : 'from_node_id';
    return q.query(
      `INSERT INTO "workflow_transitions" ("organization_id", "instance_id", "kind", "${column}", "actor_user_id", "detail", "created_at")
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [request.organizationId, instanceId, kind, nodeId, actorUserId, JSON.stringify(detail), at],
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TYPE "approval_step_actions_decision_enum" AS ENUM ('APPROVED', 'REJECTED')`);
    await q.query(`
      CREATE TABLE "approval_step_actions" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "request_id" uuid NOT NULL,
        "organization_id" uuid NOT NULL,
        "step_order" integer NOT NULL,
        "role_id" uuid,
        "actor_user_id" uuid NOT NULL,
        "decision" "approval_step_actions_decision_enum" NOT NULL,
        "comment" text,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_approval_step_actions" PRIMARY KEY ("id"),
        CONSTRAINT "FK_approval_step_actions_request" FOREIGN KEY ("request_id") REFERENCES "approval_requests"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_approval_step_actions_organization" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE
      )`);
    await q.query(`CREATE INDEX "IDX_approval_step_actions_request" ON "approval_step_actions" ("request_id")`);
    await q.query(`ALTER TABLE "approval_step_actions" ENABLE ROW LEVEL SECURITY`);
    await q.query(`ALTER TABLE "approval_step_actions" FORCE ROW LEVEL SECURITY`);
    await q.query(`
      CREATE POLICY tenant_isolation ON "approval_step_actions"
        USING (organization_id = NULLIF(current_setting('app.current_organization', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization', true), '')::uuid)`);
    await q.query(`
      INSERT INTO "approval_step_actions" ("request_id", "organization_id", "step_order", "role_id", "actor_user_id", "decision", "comment", "created_at")
      SELECT r."id", r."organization_id", substring(t."node_id" from 6)::int, t."assignee_role_id", t."completed_by_user_id",
             (CASE t."outcome" WHEN 'reject' THEN 'REJECTED' ELSE 'APPROVED' END)::"approval_step_actions_decision_enum",
             t."comment", t."completed_at"
        FROM "approval_requests" r
        JOIN "workflow_tasks" t ON t."instance_id" = r."instance_id" AND t."status" = 'COMPLETED'`);
    await q.query(`ALTER TABLE "approval_requests" ADD COLUMN "currentStep" integer`);
    await q.query(`
      UPDATE "approval_requests" r SET "currentStep" = COALESCE((
        SELECT substring(t."node_id" from 6)::int FROM "workflow_tasks" t
         WHERE t."instance_id" = r."instance_id"
         ORDER BY (t."status" = 'OPEN') DESC, t."completed_at" DESC LIMIT 1), 0)`);
    await q.query(`ALTER TABLE "approval_requests" ALTER COLUMN "currentStep" SET NOT NULL`);

    await q.query(`DROP TRIGGER IF EXISTS "${guardOf('FK_approval_requests_instance')}" ON "approval_requests"`);
    await q.query(`ALTER TABLE "approval_requests" DROP CONSTRAINT "FK_approval_requests_instance"`);
    await q.query(`ALTER TABLE "approval_requests" DROP COLUMN "instance_id"`);
    await q.query(`DELETE FROM "workflow_instances" i USING "workflow_definitions" d WHERE d."id" = i."definition_id" AND d."managed_by" = $1`, [OWNER]);
    await q.query(`DELETE FROM "workflow_definitions" WHERE "managed_by" = $1`, [OWNER]);
    await q.query(`ALTER TABLE "workflow_tasks" DROP COLUMN "excluded_user_id"`);
    await q.query(`ALTER TABLE "workflow_definitions" DROP COLUMN "managed_by"`);
    await q.query(`SELECT virtex_install_same_tenant_guards()`);
  }
}

/** The guard trigger's name, as `virtex_install_same_tenant_guards()` derives it. */
function guardOf(constraint: string): string {
  return `tg_same_tenant_${createHash('md5').update(constraint).digest('hex').slice(0, 24)}`;
}
