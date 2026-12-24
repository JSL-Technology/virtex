import { DataSource } from 'typeorm';
import { createTestOrganization, deleteTestOrganizations, describeWithDb, openTestDataSource } from '../../common/database/testing/integration-db';
import { IDEMPOTENCY_RETENTION_DAYS, IdempotencyRetentionService } from './idempotency-retention.service';

/** The answers kept for a retry have an end: they repeat the data of customers and invoices. */
describeWithDb('IdempotencyRetentionService', () => {
  let dataSource: DataSource;
  let ours: string;
  let theirs: string;

  beforeAll(async () => {
    dataSource = await openTestDataSource();
    ours = await createTestOrganization(dataSource, 'Retención');
    theirs = await createTestOrganization(dataSource, 'Retención ajena');
    for (const organizationId of [ours, theirs]) {
      for (const [key, days] of [['hoy', 0], ['ayer del plazo', IDEMPOTENCY_RETENTION_DAYS - 1], ['vencida', IDEMPOTENCY_RETENTION_DAYS + 1], ['antigua', 700]] as const) {
        await dataSource.query(
          `INSERT INTO "idempotency_records" ("organization_id", "key", "endpoint", "request_hash", "status", "created_at")
           VALUES ($1, $2, 'POST /x', repeat('0', 64), 'completed', now() - make_interval(days => $3::int))`,
          [organizationId, key, days],
        );
      }
    }
  });

  afterAll(async () => {
    await deleteTestOrganizations(dataSource, ours, theirs);
    await dataSource?.destroy();
  });

  const keysOf = async (organizationId: string) =>
    (await dataSource.query(`SELECT "key" FROM "idempotency_records" WHERE "organization_id" = $1 ORDER BY "created_at" DESC`, [organizationId])).map(({ key }: { key: string }) => key);

  it('forgets what is past the term, of the company it is given, and keeps the rest', async () => {
    const service = new IdempotencyRetentionService(dataSource);
    await expect(service.purge(ours)).resolves.toBe(2);
    await expect(keysOf(ours)).resolves.toEqual(['hoy', 'ayer del plazo']);
    await expect(keysOf(theirs)).resolves.toHaveLength(4);
    await expect(service.purge(ours)).resolves.toBe(0);
  });
});
