import type { EntityManager, QueryRunner } from 'typeorm';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from './common/database/testing/integration-db';
import { stateTestBooksCurrency } from './organizations/contracts/organization-settings.testing';
import { companyOf, companySettingsOf } from './organizations/contracts/company.contract';
import { OrganizationSettings } from './organizations/entities/organization-settings.entity';
import { Organization } from './organizations/entities/organization.entity';
import { runInTenantContext } from './shared/tenancy/tenant-context';
import { onceInTransaction } from './shared/database/once-in-transaction';
import { updateInPlace } from './shared/database/update-in-place';

/** What a document reads of its company is read once while it is issued, and is never out of date (R-15). */
describeWithDb('what is read once in a transaction, against the real schema', () => {
  let db: AppRoleHarness;
  let organizationId: string;
  let runner: QueryRunner;
  let manager: EntityManager;
  let reads: number;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'once');
    await stateTestBooksCurrency(db.uow, organizationId, 'DOP');
  });
  afterAll(() => dropTestOrganization(db.admin, organizationId));

  beforeEach(async () => {
    runner = db.admin.createQueryRunner();
    await runner.startTransaction();
    ({ manager } = runner);
    reads = 0;
    const query = runner.query.bind(runner);
    jest.spyOn(runner, 'query').mockImplementation((...args: Parameters<QueryRunner['query']>) => {
      if (/FROM "organization(s|_settings)"/.test(args[0])) reads++;
      return query(...args);
    });
  });
  afterEach(async () => {
    if (runner.isTransactionActive) await runner.rollbackTransaction();
    await runner.release();
  });

  const city = async () => (await companyOf(manager, organizationId))?.city;
  const settle = (name: string) => manager.update(Organization, { id: organizationId }, { city: name });

  it('reads it once, however many ask and however close together', () =>
    db.asTenant(organizationId, async () => {
      const [first, second] = await Promise.all([companyOf(manager, organizationId), companyOf(manager, organizationId)]);
      expect(first?.id).toBe(organizationId);
      expect(second).toBe(first);
      await companySettingsOf(manager, organizationId);
      await companySettingsOf(manager, organizationId);
      expect(reads).toBe(2);
    }));

  it('reads it again once the transaction has written that table, and only that one', () =>
    db.asTenant(organizationId, async () => {
      await city();
      await companySettingsOf(manager, organizationId);
      await settle('Santiago');
      expect(await city()).toBe('Santiago');
      await companySettingsOf(manager, organizationId);
      expect(reads).toBe(3);

      await manager.save(OrganizationSettings, { ...(await companySettingsOf(manager, organizationId)), mailSenderName: 'Cobros' });
      expect((await companySettingsOf(manager, organizationId))?.mailSenderName).toBe('Cobros');
    }));

  it('does not keep what a savepoint undid', () =>
    db.asTenant(organizationId, async () => {
      await settle('La Vega');
      await runner.startTransaction();
      await settle('Moca');
      expect(await city()).toBe('Moca');
      await runner.rollbackTransaction();
      expect(await city()).toBe('La Vega');
    }));

  it('starts afresh in the next transaction of the same connection', () =>
    db.asTenant(organizationId, async () => {
      await city();
      await runner.commitTransaction();
      await db.admin.query(`UPDATE organizations SET city = 'Baní' WHERE id = $1`, [organizationId]);
      await runner.startTransaction();
      expect(await city()).toBe('Baní');
    }));

  it('reads every time outside a transaction', () =>
    db.asTenant(organizationId, async () => {
      await runner.rollbackTransaction();
      await city();
      await city();
      expect(reads).toBe(2);
    }));

  it('does not answer one company with what the connection could see for another', () =>
    db.asTenant(organizationId, async () => {
      const asked: Array<string | undefined> = [];
      const ask = (tenant: string) =>
        runInTenantContext({ organizationId: tenant, manager }, () =>
          onceInTransaction(manager, Organization, 'same key', async () => {
            asked.push(tenant);
            return tenant;
          }),
        );
      expect([await ask('a'), await ask('b'), await ask('a')]).toEqual(['a', 'b', 'a']);
      expect(asked).toEqual(['a', 'b']);
    }));

  it('forgets a reading that failed', () =>
    db.asTenant(organizationId, async () => {
      const answers = [() => Promise.reject(new Error('cut off')), () => Promise.resolve('there')];
      const ask = () => onceInTransaction(manager, Organization, 'failing', () => (answers.shift() as () => Promise<string>)());
      await expect(ask()).rejects.toThrow('cut off');
      await expect(ask()).resolves.toBe('there');
    }));

  it('writes the named columns of a row it holds without reading it back, and dates it', () =>
    db.asTenant(organizationId, async () => {
      const settings = await manager.findOneByOrFail(OrganizationSettings, { organizationId });
      reads = 0;
      const written = await updateInPlace(manager, OrganizationSettings, settings, { mailSenderName: 'Facturación' });
      expect(written).toBe(settings);
      expect(reads).toBe(0);
      expect(await manager.findOneByOrFail(OrganizationSettings, { organizationId })).toEqual(written);
    }));

  it('never writes the row of another company, and says so', () =>
    db.asTenant(organizationId, async () => {
      const settings = await manager.findOneByOrFail(OrganizationSettings, { organizationId });
      const stranger = manager.create(OrganizationSettings, { ...settings, organizationId: '66666666-6666-4666-8666-666666666666' });
      await expect(updateInPlace(manager, OrganizationSettings, stranger, { mailSenderName: 'Ajena' })).rejects.toThrow(/not there/);
      expect((await manager.findOneByOrFail(OrganizationSettings, { organizationId })).mailSenderName).not.toBe('Ajena');
    }));

  afterAll(() => db?.close());
});
