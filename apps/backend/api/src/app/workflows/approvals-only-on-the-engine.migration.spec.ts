import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';
import { createTestOrganization, describeWithDb } from '../common/database/testing/integration-db';
import { MigrationProbe, openMigrationProbe } from '../common/database/testing/migration-probe';
import { ApprovalsOnlyOnTheEngine1790202400000 } from '../database/migrations/1790202400000-ApprovalsOnlyOnTheEngine';

/**
 * Approvals keep one record, their run (ApprovalsOnlyOnTheEngine1790202400000). Up gives its run to
 * a request written without one, and stops on one nobody can decide; down puts the former engine's
 * cursor and decisions back, from the runs.
 *
 * Runs on a database of its own, migrated to just before this migration: it writes a request as the
 * former engine left it, with no run, and runs the migration forward, back and forward again.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('ApprovalsOnlyOnTheEngine migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  let q: QueryRunner;
  let org: string;
  let approver: string;
  let requester: string;
  let role: string;
  const migration = new ApprovalsOnlyOnTheEngine1790202400000();
  const stamp = Date.now();

  const user = async (name: string) =>
    (
      await q.query(`INSERT INTO users ("firstName", "lastName", email, organization_id) VALUES ($1, 'QA', $2, $3) RETURNING id`, [
        name,
        `qa-approvals-contraction-${name}-${stamp}@virtex.test`,
        org,
      ])
    )[0].id as string;
  const policy = async (documentType: string, steps: number) => {
    const [{ id }] = await q.query(`INSERT INTO approval_policies (organization_id, name, "documentType") VALUES ($1, $2, $3) RETURNING id`, [
      org,
      `QA ${documentType}`,
      documentType,
    ]);
    for (let order = 1; order <= steps; order++) {
      await q.query(`INSERT INTO approval_policy_steps ("order", "minAmount", "roleId", "policyId") VALUES ($1, 0, $2, $3)`, [order, role, id]);
    }
    return id as string;
  };
  /** A pending request as the former engine wrote it: its cursor, no run. */
  const withoutRun = async (policyId: string, documentType: string, currentStep: number) =>
    (
      await q.query(
        `INSERT INTO approval_requests (organization_id, "documentId", "documentType", status, "policyId", requested_by_user_id, amount, "currentStep")
         VALUES ($1, $2, $3, 'PENDING', $4, $5, 500, $6) RETURNING id`,
        [org, randomUUID(), documentType, policyId, requester, currentStep],
      )
    )[0].id as string;
  const tasksOf = (request: string) =>
    q.query(
      `SELECT t.node_id AS "node", t.status, t.outcome, t.completed_by_user_id AS "by", t.comment
         FROM workflow_tasks t JOIN approval_requests r ON r.instance_id = t.instance_id
        WHERE r.id = $1 ORDER BY t.node_id`,
      [request],
    );

  beforeAll(async () => {
    probe = await openMigrationProbe('approvals_only_on_the_engine', migration);
    ds = probe.dataSource;
    org = await createTestOrganization(ds, 'QA-approvals-contraction');
    q = ds.createQueryRunner();
    await q.startTransaction();
    role = (
      await q.query(`INSERT INTO roles (name, permissions, organization_id, is_system_role) VALUES ('QA aprobador', 'workflows:decide', $1, false) RETURNING id`, [org])
    )[0].id;
    approver = await user('approver');
    requester = await user('requester');
  });

  afterAll(async () => {
    if (q?.isTransactionActive) await q.rollbackTransaction();
    await q?.release();
    await probe?.drop();
  });

  it('up stops on a request nobody can decide, names it, and changes nothing', async () => {
    await q.query(`SAVEPOINT undecidable`);
    const stuck = await withoutRun(await policy('PERIOD_REOPENING', 0), 'PERIOD_REOPENING', 1);

    await expect(migration.up(q)).rejects.toThrow(new RegExp(`without a run, that nobody can decide: ${stuck}\\. .*has no steps`));
    expect(await q.query(`SELECT to_regclass('public.approval_step_actions') IS NOT NULL AS "kept"`)).toEqual([{ kept: true }]);
    await q.query(`ROLLBACK TO SAVEPOINT undecidable`);
  });

  let request: string;

  it('up gives its run to a request written without one, with the decisions already taken', async () => {
    const policyId = await policy('VENDOR_BILL', 2);
    request = await withoutRun(policyId, 'VENDOR_BILL', 2);
    await q.query(
      `INSERT INTO approval_step_actions (request_id, organization_id, step_order, role_id, actor_user_id, decision, comment)
       VALUES ($1, $2, 1, $3, $4, 'APPROVED', 'Conforme')`,
      [request, org, role, approver],
    );

    await migration.up(q);

    expect(await tasksOf(request)).toEqual([
      { node: 'step-1', status: 'COMPLETED', outcome: 'approve', by: approver, comment: 'Conforme' },
      { node: 'step-2', status: 'OPEN', outcome: null, by: null, comment: null },
    ]);
    expect(
      await q.query(
        `SELECT to_regclass('public.approval_step_actions') AS "decisions", to_regprocedure('public.virtex_detach_approval_run()') AS "detach",
                to_regclass('public."IDX_approval_requests_without_run"') AS "index"`,
      ),
    ).toEqual([{ decisions: null, detach: null, index: null }]);
    expect(
      await q.query(
        `SELECT column_name AS "column", is_nullable AS "nullable" FROM information_schema.columns
          WHERE table_name = 'approval_requests' AND column_name IN ('currentStep', 'instance_id')`,
      ),
    ).toEqual([{ column: 'instance_id', nullable: 'NO' }]);
  });

  it('down puts the cursor and the decisions back as the former engine read them, from the run', async () => {
    await migration.down(q);

    expect(await q.query(`SELECT "currentStep", instance_id IS NOT NULL AS "hasRun" FROM approval_requests WHERE id = $1`, [request])).toEqual([
      { currentStep: 2, hasRun: true },
    ]);
    expect(
      await q.query(
        `SELECT step_order AS "step", role_id AS "role", actor_user_id AS "by", decision, comment FROM approval_step_actions WHERE request_id = $1`,
        [request],
      ),
    ).toEqual([{ step: 1, role, by: approver, decision: 'APPROVED', comment: 'Conforme' }]);
  });

  it('up again keeps the run it has: nothing is converted twice', async () => {
    const [{ instance_id: run }] = await q.query(`SELECT instance_id FROM approval_requests WHERE id = $1`, [request]);
    await migration.up(q);
    expect(await q.query(`SELECT instance_id FROM approval_requests WHERE id = $1`, [request])).toEqual([{ instance_id: run }]);
    expect(await tasksOf(request)).toHaveLength(2);
  });
});
