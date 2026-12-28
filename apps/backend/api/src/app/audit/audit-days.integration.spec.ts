import { DataSource } from 'typeorm';
import {
  createTestOrganization, describeWithDb, dropTestOrganization, newId, openTestDataSource,
} from '../common/database/testing/integration-db';
import { AuditTrailService } from './audit.service';
import { AuditLog } from './entities/audit-log.entity';

describeWithDb('the audit trail of a day', () => {
  let ds: DataSource;
  let organizationId: string;
  let service: AuditTrailService;

  beforeAll(async () => {
    ds = await openTestDataSource();
    organizationId = await createTestOrganization(ds, 'QA- audit days');
    service = new AuditTrailService(ds.getRepository(AuditLog));
    // Santo Domingo is four hours behind UTC: its 14th goes from 04:00 to 04:00.
    for (const [entity, at] of [
      ['night of the 13th', '2026-09-14T03:59:59.999Z'],
      ['first of the 14th', '2026-09-14T04:00:00.000Z'],
      ['night of the 14th', '2026-09-15T03:59:59.999Z'],
      ['first of the 15th', '2026-09-15T04:00:00.000Z'],
    ]) {
      await ds.query(
        `INSERT INTO "audit_logs" ("id", "organization_id", "entity", "entity_id", "actionType", "created_at") VALUES ($1, $2, $3, $5, 'UPDATE', $4)`,
        [await newId(ds), organizationId, entity, at, 'QA-'],
      );
    }
  });
  afterAll(() => dropTestOrganization(ds, organizationId));

  const found = async (from?: string, to?: string) => (await service.find(organizationId, { from, to })).rows.map((row) => row.entity);

  it('is the day of the company, not that of UTC', async () => {
    expect(await found('2026-09-14', '2026-09-14')).toEqual(['night of the 14th', 'first of the 14th']);
  });

  it('is open on the side that is not given', async () => {
    expect(await found('2026-09-15')).toEqual(['first of the 15th']);
    expect(await found(undefined, '2026-09-13')).toEqual(['night of the 13th']);
    expect(await found()).toHaveLength(4);
  });
});
