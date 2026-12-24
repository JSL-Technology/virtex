import { createHash } from 'node:crypto';
import { MigrationInterface, QueryRunner } from 'typeorm';
import { APPROVAL_OWNER as OWNER, giveRequestsTheirRun } from './support/approval-runs-1790133900000';

/**
 * One engine for every process (audit 2026-12-18, R-24).
 *
 * The approvals of bills, entries and adjustments ran on an engine of their own, beside the
 * workflow engine: its own step cursor (`approval_requests."currentStep"`), its own record
 * (`approval_step_actions`). They run on the workflow engine now, and each request points at its run.
 *
 * The two copies stay for one version, because the version before this one decides on them and going
 * back to it is the way out of a bad release (docs/operacion/releases-y-reversion.md). This version
 * keeps them up to date. What the previous one writes meanwhile —after a way back, or while both
 * serve during a rollout— is told apart by `instance_id`: a request it raised has none, and a step it
 * decided detaches the run that did not hear of it. `WorkflowsService` gives those a run on sight.
 * The next version drops the copies, the trigger and the null (tools/db/awaiting-removal.json).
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

    await giveRequestsTheirRun(q, { onUndecidable: ({ message }) => console.warn(message) });

    await q.query(`CREATE UNIQUE INDEX "UQ_approval_requests_instance" ON "approval_requests" ("instance_id")`);
    await q.query(`CREATE INDEX "IDX_approval_requests_without_run" ON "approval_requests" ("organization_id") WHERE "instance_id" IS NULL`);
    await q.query(
      `ALTER TABLE "approval_requests" ADD CONSTRAINT "FK_approval_requests_instance"
         FOREIGN KEY ("instance_id") REFERENCES "workflow_instances"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    // Both tables carry a tenant: a request may not point at another company's run.
    await q.query(`SELECT virtex_install_same_tenant_guards()`);

    // This version completes the task before it writes the decision. A decision whose step no task of
    // the run completed was taken by the previous version, and that run is no longer the truth.
    await q.query(`
      CREATE FUNCTION virtex_detach_approval_run() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
      DECLARE run uuid;
      BEGIN
        SELECT r."instance_id" INTO run FROM "approval_requests" r WHERE r."id" = NEW."request_id";
        IF run IS NULL OR EXISTS (
          SELECT 1 FROM "workflow_tasks" t
           WHERE t."instance_id" = run AND t."status" = 'COMPLETED' AND t."node_id" = 'step-' || NEW."step_order"
        ) THEN
          RETURN NULL;
        END IF;
        UPDATE "approval_requests" SET "instance_id" = NULL WHERE "id" = NEW."request_id";
        UPDATE "workflow_tasks" SET "status" = 'CANCELLED' WHERE "instance_id" = run AND "status" = 'OPEN';
        UPDATE "workflow_instances" SET "status" = 'CANCELLED', "tokens" = '[]', "completed_at" = now() WHERE "id" = run AND "status" = 'RUNNING';
        RETURN NULL;
      END $$`);
    await q.query(`
      CREATE TRIGGER "tg_approval_step_actions_detach_run" AFTER INSERT ON "approval_step_actions"
        FOR EACH ROW EXECUTE FUNCTION virtex_detach_approval_run()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TRIGGER "tg_approval_step_actions_detach_run" ON "approval_step_actions"`);
    await q.query(`DROP FUNCTION virtex_detach_approval_run()`);
    await q.query(`DROP TRIGGER IF EXISTS "${guardOf('FK_approval_requests_instance')}" ON "approval_requests"`);
    await q.query(`ALTER TABLE "approval_requests" DROP CONSTRAINT "FK_approval_requests_instance"`);
    // Its two indexes go with the column.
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
