import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';
import { IDEMPOTENCY_RETENTION_DAYS, IdempotencyRetentionService } from './idempotency-retention.service';

/** The answers kept for a retry have an end: they repeat the data of customers and invoices. */
describeWithDb('IdempotencyRetentionService', () => {
  let db: AppRoleHarness;
  let ours: string;
  let theirs: string;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    ours = await createTestOrganization(db.admin, 'Retención');
    theirs = await createTestOrganization(db.admin, 'Retención ajena');
    for (const organizationId of [ours, theirs]) {
      for (const [key, days] of [['hoy', 0], ['ayer del plazo', IDEMPOTENCY_RETENTION_DAYS - 1], ['vencida', IDEMPOTENCY_RETENTION_DAYS + 1], ['antigua', 700]] as const) {
        await db.admin.query(
          `INSERT INTO "idempotency_records" ("organization_id", "key", "endpoint", "request_hash", "status", "created_at")
           VALUES ($1, $2, 'POST /x', repeat('0', 64), 'completed', now() - make_interval(days => $3::int))`,
          [organizationId, key, days],
        );
      }
    }
  });

  afterAll(async () => {
    await deleteTestOrganizations(db.admin, ours, theirs);
    await db?.close();
  });

  const keysOf = async (organizationId: string) =>
    (await db.admin.query(`SELECT "key" FROM "idempotency_records" WHERE "organization_id" = $1 ORDER BY "created_at" DESC`, [organizationId])).map(({ key }: { key: string }) => key);

  // As the nightly job runs it: each company in a unit of work of its own, opened by the service.
  it('forgets what is past the term, of the company it is given, and keeps the rest', async () => {
    const service = new IdempotencyRetentionService(db.uow);
    await expect(service.purge(ours)).resolves.toBe(2);
    await expect(keysOf(ours)).resolves.toEqual(['hoy', 'ayer del plazo']);
    await expect(keysOf(theirs)).resolves.toHaveLength(4);
    await expect(service.purge(ours)).resolves.toBe(0);
  });

  it('purges in that company\'s unit of work even when asked from another company\'s', async () => {
    const service = new IdempotencyRetentionService(db.uow);
    // From inside the other company's unit of work, the purge still reaches only `theirs`, in its own.
    await expect(db.asTenant(ours, () => service.purge(theirs))).resolves.toBe(2);
    await expect(keysOf(theirs)).resolves.toHaveLength(2);
    await expect(keysOf(ours)).resolves.toEqual(['hoy', 'ayer del plazo']);
  });
});
