import { randomUUID } from 'crypto';
import { ProcessFiscalBinding } from './process-fiscal-binding';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';

/**
 * AUDIT-012 against PostgreSQL, as the application role: with two companies in the database, the
 * process fiscal channel serves the company it is bound to and only while the declared taxpayer is
 * that company's; the other company gets no channel at all.
 */
describeWithDb('ProcessFiscalBinding', () => {
  let db: AppRoleHarness;
  let bound: string;
  let other: string;
  const taxIdOf = { bound: `13${String(Date.now()).slice(-7)}`, other: `10${String(Date.now()).slice(-7)}` };

  const binding = (env: Record<string, string>) =>
    new ProcessFiscalBinding({ get: (key: string) => env[key] } as never, db.uow);

  beforeAll(async () => {
    db = await openAppRoleHarness();
    bound = await createTestOrganization(db.admin, 'fiscal-bound');
    other = await createTestOrganization(db.admin, 'fiscal-other');
    await db.admin.query(`UPDATE organizations SET tax_id = $2 WHERE id = $1`, [bound, taxIdOf.bound]);
    await db.admin.query(`UPDATE organizations SET tax_id = $2 WHERE id = $1`, [other, taxIdOf.other]);
  });

  afterAll(async () => {
    await dropTestOrganization(db.admin, bound);
    await dropTestOrganization(db.admin, other);
  });

  afterAll(() => db?.close());

  it('serves the bound company, never the other one', async () => {
    const b = binding({ EINVOICE_PROCESS_TENANT: bound, EINVOICE_DO_TAXPAYER_ID: taxIdOf.bound });
    await expect(b.onModuleInit()).resolves.toBeUndefined();
    await expect(b.credentialServes(bound, 'DO')).resolves.toBe(true);
    await expect(b.credentialServes(other, 'DO')).resolves.toBe(false);
  });

  it('refuses the credential when the declared taxpayer is the other company’s', async () => {
    const b = binding({ EINVOICE_PROCESS_TENANT: bound, EINVOICE_DO_TAXPAYER_ID: taxIdOf.other });
    await expect(b.credentialServes(bound, 'DO')).resolves.toBe(false);
  });

  it('compares tax ids without separators', async () => {
    const formatted = `${taxIdOf.bound.slice(0, 3)}-${taxIdOf.bound.slice(3)}`;
    const b = binding({ EINVOICE_PROCESS_TENANT: bound, EINVOICE_DO_TAXPAYER_ID: formatted });
    await expect(b.credentialServes(bound, 'DO')).resolves.toBe(true);
  });

  it('does not boot when the bound company does not exist', async () => {
    await expect(binding({ EINVOICE_PROCESS_TENANT: randomUUID() }).onModuleInit()).rejects.toThrow(/names no company/);
  });

  it('does not boot with the deprecated switch in a database of several companies, and serves none', async () => {
    const legacy = binding({ EINVOICE_PROCESS_CREDENTIALS: 'allow', EINVOICE_DO_TAXPAYER_ID: taxIdOf.bound });
    await expect(legacy.onModuleInit()).rejects.toThrow(/companies in the database/);
    await expect(legacy.credentialServes(bound, 'DO')).resolves.toBe(false);
    await expect(legacy.credentialServes(other, 'DO')).resolves.toBe(false);
  });
});
