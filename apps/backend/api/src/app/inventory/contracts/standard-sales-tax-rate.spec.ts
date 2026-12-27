import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';
import { standardSalesTaxRate } from './sellable-product.contract';

/**
 * The default rate of a taxed product is the country's GENERAL rate, not the highest rate in the
 * tenant's list (audit 2026-11-07, FAC-TX-02): a 28 % luxury rate must not become everyone's ITBIS.
 */
describeWithDb('standardSalesTaxRate', () => {
  let db: AppRoleHarness;
  let doOrg: string;
  let usOrg: string;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    doOrg = await createTestOrganization(db.admin, 'QA-std-rate-DO');
    usOrg = await createTestOrganization(db.admin, 'QA-std-rate-US');
    await db.admin.query(`UPDATE organizations SET country = 'DO' WHERE id = $1`, [doOrg]);
    await db.admin.query(`UPDATE organizations SET country = 'US' WHERE id = $1`, [usOrg]);
    for (const [org, name, rate] of [[doOrg, 'ITBIS 18%', 18], [doOrg, 'QA-Lujo 28%', 28], [usOrg, 'QA-TX 8.25%', 8.25]] as const) {
      await db.admin.query(`INSERT INTO taxes (name, rate, type, organization_id) VALUES ($1, $2, 'Porcentaje', $3)`, [name, rate, org]);
    }
  });
  afterAll(async () => {
    await deleteTestOrganizations(db?.admin, doOrg);
    await dropTestOrganization(db.admin, usOrg);
  });

  afterAll(() => db?.close());

  it("takes the country's general rate, whatever higher rate the tenant registers", async () => {
    expect(await db.asTenant(doOrg, (manager) => standardSalesTaxRate(manager, doOrg))).toBe(0.18);
  });

  it("falls back to the tenant's own list where the market has no national rate", async () => {
    expect(await db.asTenant(usOrg, (manager) => standardSalesTaxRate(manager, usOrg))).toBeCloseTo(0.0825, 6);
  });

  // The rate in force is the one in force on the company's day, not the database server's: the
  // query read `CURRENT_DATE`, so it was never asked which day the company is in. Only the clock
  // the application reads is moved here (to 15 June 2020, in the company's zone); the server's is
  // today's, and under `CURRENT_DATE` the rate taking effect on the company's tomorrow was taken.
  it("takes the rate in force on the company's own day, not the server's", async () => {
    const tomorrow = await db.admin.query(
      `INSERT INTO taxes (name, rate, type, organization_id, effective_from) VALUES ('QA-TX 9% from 2020-06-16', 9, 'Porcentaje', $1, '2020-06-16') RETURNING id`,
      [usOrg],
    );
    jest.useFakeTimers({
      now: new Date('2020-06-15T12:00:00Z'),
      doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance'],
    });
    try {
      expect(await db.asTenant(usOrg, (manager) => standardSalesTaxRate(manager, usOrg))).toBeCloseTo(0.0825, 6);
    } finally {
      jest.useRealTimers();
      await db.admin.query(`DELETE FROM taxes WHERE id = $1`, [tomorrow[0].id]);
    }
  });
});
