import { MigrationInterface, QueryRunner } from 'typeorm';
import { giveRequestsTheirRun } from './support/approval-runs-1790133900000';

/**
 * Approvals keep one record, their run on the workflow engine (the contraction of
 * ApprovalsRunOnTheWorkflowEngine1790133900000).
 *
 * That migration moved approvals onto the engine and kept the former engine's copies —the step cursor
 * `approval_requests."currentStep"` and the decisions in `approval_step_actions`— for the previous
 * version, which decided on them. This version kept both up to date, and gave a run on sight to what
 * the previous one wrote (`WorkflowsService.adopt`). That version was never published (no `v*` tag;
 * release.yml publishes only from one), so the copies, the trigger that detached a run when the
 * previous version decided a step, and the null that marked its requests go.
 *
 * A request still without a run gets one first, with the conversion of that migration. One that
 * cannot be converted —its policy was left without steps, so nobody could decide it— stops the
 * migration and is named: `instance_id` becomes NOT NULL, and its document needs a decision by
 * someone, not a guess.
 *
 * Down puts the copies back as the previous version read them, from the runs: the step each request
 * waits on (or the one decided last), and one decision per completed task, with its author, role,
 * comment and hour. `currentStep` returns as the last column of the table.
 */
export class ApprovalsOnlyOnTheEngine1790202400000 implements MigrationInterface {
  name = 'ApprovalsOnlyOnTheEngine1790202400000';

  public async up(q: QueryRunner): Promise<void> {
    const undecidable: string[] = [];
    await giveRequestsTheirRun(q, { onUndecidable: ({ message }) => undecidable.push(message) });
    const [{ left }]: Array<{ left: string | null }> = await q.query(
      `SELECT string_agg("id"::text, ', ' ORDER BY "id") AS "left" FROM (SELECT "id" FROM "approval_requests" WHERE "instance_id" IS NULL ORDER BY "id" LIMIT 20) AS r`,
    );
    if (left) {
      throw new Error(
        `Approval requests without a run, that nobody can decide: ${left}. ${undecidable.join(' ')} ` +
          'Give their policy its steps again, or resolve their documents, and run the migration again.',
      );
    }

    // The conversion's writes queue the deferred same-tenant checks of the runs it wrote, and
    // PostgreSQL alters no table with a check still pending: they run here, before the schema moves.
    await q.query(`SET CONSTRAINTS ALL IMMEDIATE`);
    await q.query(`DROP TRIGGER "tg_approval_step_actions_detach_run" ON "approval_step_actions"`);
    await q.query(`DROP FUNCTION virtex_detach_approval_run()`);
    // Its policies, indexes, keys and same-tenant guard go with it.
    await q.query(`DROP TABLE "approval_step_actions"`);
    await q.query(`DROP TYPE "public"."approval_step_actions_decision_enum"`);
    await q.query(`DROP INDEX "public"."IDX_approval_requests_without_run"`);
    await q.query(`ALTER TABLE "approval_requests" DROP COLUMN "currentStep"`);
    await q.query(`ALTER TABLE "approval_requests" ALTER COLUMN "instance_id" SET NOT NULL`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "approval_requests" ALTER COLUMN "instance_id" DROP NOT NULL`);
    await q.query(`ALTER TABLE "approval_requests" ADD "currentStep" integer`);
    // The open task's step; on a resolved request, the step of its last decision.
    await q.query(`
      UPDATE "approval_requests" r SET "currentStep" = coalesce(
        (SELECT substring(t."node_id" FROM '^step-(\\d+)$')::int FROM "workflow_tasks" t
          WHERE t."instance_id" = r."instance_id" AND t."status" = 'OPEN' ORDER BY t."created_at" DESC LIMIT 1),
        (SELECT substring(t."node_id" FROM '^step-(\\d+)$')::int FROM "workflow_tasks" t
          WHERE t."instance_id" = r."instance_id" AND t."status" = 'COMPLETED' ORDER BY t."completed_at" DESC NULLS LAST LIMIT 1),
        1)`);
    await q.query(`ALTER TABLE "approval_requests" ALTER COLUMN "currentStep" SET NOT NULL`);
    await q.query(`CREATE INDEX "IDX_approval_requests_without_run" ON "approval_requests" ("organization_id") WHERE "instance_id" IS NULL`);

    await q.query(`CREATE TYPE "public"."approval_step_actions_decision_enum" AS ENUM('APPROVED', 'REJECTED')`);
    await q.query(`
      CREATE TABLE "approval_step_actions" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "request_id" uuid NOT NULL,
        "organization_id" uuid NOT NULL,
        "step_order" integer NOT NULL,
        "role_id" uuid,
        "actor_user_id" uuid NOT NULL,
        "decision" "public"."approval_step_actions_decision_enum" NOT NULL,
        "comment" text,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_approval_step_actions" PRIMARY KEY ("id")
      )`);
    await q.query(`CREATE INDEX "IDX_approval_step_actions_request" ON "approval_step_actions" ("request_id")`);
    await q.query(`
      ALTER TABLE "approval_step_actions" ADD CONSTRAINT "FK_approval_step_actions_organization"
        FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE`);
    await q.query(`
      ALTER TABLE "approval_step_actions" ADD CONSTRAINT "FK_approval_step_actions_request"
        FOREIGN KEY ("request_id") REFERENCES "approval_requests"("id") ON DELETE CASCADE`);
    await q.query(`
      INSERT INTO "approval_step_actions" ("request_id", "organization_id", "step_order", "role_id", "actor_user_id", "decision", "comment", "created_at")
      SELECT r."id", r."organization_id", substring(t."node_id" FROM '^step-(\\d+)$')::int, t."assignee_role_id", t."completed_by_user_id",
             CASE WHEN t."outcome" = 'reject' THEN 'REJECTED' ELSE 'APPROVED' END::"public"."approval_step_actions_decision_enum",
             t."comment", coalesce(t."completed_at", t."updated_at")
        FROM "approval_requests" r JOIN "workflow_tasks" t ON t."instance_id" = r."instance_id"
       WHERE t."status" = 'COMPLETED' AND t."node_id" ~ '^step-\\d+$' AND t."completed_by_user_id" IS NOT NULL`);
    await q.query(`ALTER TABLE "approval_step_actions" ENABLE ROW LEVEL SECURITY`);
    await q.query(`ALTER TABLE "approval_step_actions" FORCE ROW LEVEL SECURITY`);
    await q.query(`
      CREATE POLICY tenant_isolation ON "approval_step_actions"
        USING ("organization_id" = NULLIF(current_setting('app.current_organization', true), '')::uuid)
        WITH CHECK ("organization_id" = NULLIF(current_setting('app.current_organization', true), '')::uuid)`);
    await q.query(`SELECT virtex_let_owner_maintain()`);
    await q.query(`SELECT virtex_install_same_tenant_guards()`);
    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "approval_step_actions" TO virtex_app;
        END IF;
      END
      $$`);

    // Created as ApprovalsRunOnTheWorkflowEngine1790133900000 wrote it, after the decisions: each of
    // them has its completed task, so none would detach a run, but none has to be asked.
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
}
