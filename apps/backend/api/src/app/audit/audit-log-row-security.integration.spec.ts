import { randomUUID } from 'node:crypto';
import { AuditLog, ActionType } from './entities/audit-log.entity';
import { AuditTrailService } from './audit.service';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';
import { auditTrailFor } from './audit.testing';

/**
 * Who reads and who writes the audit trail (AUDIT-008, `AuditLogsRowSecurity1790200200000`).
 *
 * The trail had no policy, because a row of it may belong to no company. Every company's request
 * could read every company's history of invoices, payments and permissions, and append to it. These
 * run as the application role against the migrated schema: the policies are what is under test, and
 * only PostgreSQL can show them.
 */
describeWithDb('the audit trail under row-level security', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let trail: AuditTrailService;
  let companyA: string;
  let companyB: string;
  // The trail is append-only: each test writes under ids of its own and never cleans up after.
  const entityId = () => `qa-trail-${randomUUID()}`;
  const event = (organizationId: string | null, id: string, userId: string | null = null) => ({
    userId,
    organizationId,
    entity: 'qa_trail',
    entityId: id,
    actionType: ActionType.UPDATE,
    newValue: { probe: true },
  });
  // What is really there, read past the policies.
  const stored = (id: string) =>
    db.admin.query(`SELECT organization_id AS "organizationId", user_id AS "userId" FROM audit_logs WHERE entity_id = $1`, [id]);
  const visible = (id: string) => db.uow.getRepository(AuditLog).count({ where: { entityId: id } });

  beforeAll(async () => {
    db = await openAppRoleHarness();
    trail = auditTrailFor(db.uow);
    companyA = await createTestOrganization(db.admin, 'Rastro A');
    companyB = await createTestOrganization(db.admin, 'Rastro B');
  });

  afterAll(async () => {
    await deleteTestOrganizations(db?.admin, companyA);
    await dropTestOrganization(db?.admin, companyB);
    await db?.close();
  });

  it("shows a company its own trail, and no other company's", async () => {
    const ofA = entityId();
    const ofB = entityId();
    await db.asTenant(companyA, (manager) => trail.recordManyWithManager(manager, [event(companyA, ofA)]));
    await db.asTenant(companyB, (manager) => trail.recordManyWithManager(manager, [event(companyB, ofB)]));

    expect(await db.asTenant(companyA, async () => [await visible(ofA), await visible(ofB)])).toEqual([1, 0]);
    expect(await db.asTenant(companyB, async () => [await visible(ofA), await visible(ofB)])).toEqual([0, 1]);
    // No company, no trail.
    const [{ count }] = await db.app.query(`SELECT count(*)::int AS count FROM audit_logs WHERE entity_id = ANY($1)`, [[ofA, ofB]]);
    expect(count).toBe(0);
  });

  it('lets a company append to its own trail and to no other', async () => {
    const intoB = entityId();
    await db.asTenant(companyA, async (manager) => {
      // The service hands the database the company the event names; the policy refuses it.
      await expect(trail.recordManyWithManager(manager, [event(companyB, intoB)])).rejects.toMatchObject({ code: '42501' });
      // And for a write that does not go through the service.
      await expect(
        manager.query(
          `INSERT INTO audit_logs (organization_id, entity, entity_id, "actionType") VALUES ($1, 'qa_trail', $2, 'UPDATE')`,
          [companyB, intoB],
        ),
      ).rejects.toMatchObject({ code: '42501' });
      await expect(
        manager.query(`INSERT INTO audit_logs (organization_id, entity, entity_id, "actionType") VALUES (NULL, 'qa_trail', $1, 'UPDATE')`, [intoB]),
      ).rejects.toMatchObject({ code: '42501' });
    });
    expect(await stored(intoB)).toEqual([]);
  });

  it('writes an event of no company only through its function, and shows it to its person alone', async () => {
    const person = randomUUID();
    const signIn = entityId();
    // A sign-in: no request with a company is open yet.
    await trail.record(person, 'qa_trail', signIn, ActionType.LOGIN, { method: 'password' }, undefined, undefined, null);
    expect(await stored(signIn)).toEqual([{ organizationId: null, userId: person }]);

    expect(await db.uow.asPerson(person, () => visible(signIn))).toBe(1);
    expect(await db.uow.asPerson(randomUUID(), () => visible(signIn))).toBe(0);
    expect(await db.asTenant(companyA, () => visible(signIn))).toBe(0);
  });

  it('never lets the application change or delete a row of the trail', async () => {
    const id = entityId();
    await db.asTenant(companyA, async (manager) => {
      await trail.recordManyWithManager(manager, [event(companyA, id)]);
      await expect(manager.query(`UPDATE audit_logs SET entity = 'rewritten' WHERE entity_id = $1`, [id])).rejects.toMatchObject({ code: '42501' });
      await expect(manager.query(`DELETE FROM audit_logs WHERE entity_id = $1`, [id])).rejects.toMatchObject({ code: '42501' });
    });
    expect(await stored(id)).toEqual([{ organizationId: companyA, userId: null }]);
  });

  it("keeps the caller's work when an event it records on the side cannot be written", async () => {
    // A failed INSERT aborts the transaction in PostgreSQL, and COMMIT then answers ROLLBACK with no
    // error. `record` writes in a savepoint of the caller's transaction, so its failure is its own.
    const kept = entityId();
    const failed = entityId();
    await db.asTenant(companyA, () =>
      db.uow.transaction(async (manager) => {
        await trail.recordManyWithManager(manager, [event(companyA, kept)]);
        // Not a uuid: PostgreSQL refuses the row.
        await trail.record('not-a-uuid', 'qa_trail', failed, ActionType.READ, { probe: true });
      }),
    );
    expect(await stored(kept)).toEqual([{ organizationId: companyA, userId: null }]);
    expect(await stored(failed)).toEqual([]);
  });

  it("writes a batch of company rows and rows of no company in the caller's transaction, or none of them", async () => {
    const ofCompany = entityId();
    const ofNone = entityId();
    await db.asTenant(companyA, (manager) =>
      trail.recordManyWithManager(manager, [event(companyA, ofCompany), event(null, ofNone)]),
    );
    expect(await stored(ofCompany)).toEqual([{ organizationId: companyA, userId: null }]);
    expect(await stored(ofNone)).toEqual([{ organizationId: null, userId: null }]);

    const rolledBack = [entityId(), entityId()];
    await expect(
      db.asTenant(companyA, () =>
        db.uow.transaction(async (manager) => {
          await trail.recordManyWithManager(manager, [event(companyA, rolledBack[0]), event(null, rolledBack[1])]);
          throw new Error('the change failed after its trail was written');
        }),
      ),
    ).rejects.toThrow('the change failed');
    expect(await stored(rolledBack[0])).toEqual([]);
    expect(await stored(rolledBack[1])).toEqual([]);
  });

  it("names the unit of work's company when the caller names none", async () => {
    const id = entityId();
    await db.asTenant(companyA, () => trail.record(null, 'qa_trail', id, ActionType.UPDATE, { probe: true }));
    expect(await stored(id)).toEqual([{ organizationId: companyA, userId: null }]);
  });
});
