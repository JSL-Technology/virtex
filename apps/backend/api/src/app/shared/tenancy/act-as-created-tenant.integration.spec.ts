import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';
import { actAsCreatedTenant, actAsTenantWithin, stampTenantOnTransaction } from './tenant-job';

/**
 * Who a transaction acts for after a company is created in it, as the application's role.
 *
 * A signup's transaction acted for no company, and becomes the one it created (`actAsCreatedTenant`).
 * A subsidiary is created in its parent's transaction, which writes the new company's rows as the
 * new company (`actAsTenantWithin`) and then goes on as the parent: the link between the two is the
 * parent's to write (`organization_subsidiaries`).
 */
describeWithDb('a transaction that creates a company', () => {
  jest.setTimeout(60_000);
  let db: AppRoleHarness;
  let parent: string;
  let created: string;
  // Unset on a fresh connection, empty once reset: both are no company.
  const acting = (m: { query: (sql: string) => Promise<Array<{ acting: string | null }>> }) =>
    m.query(`SELECT current_setting('app.current_organization', true) AS acting`).then((rows) => rows[0].acting ?? '');

  beforeAll(async () => {
    db = await openAppRoleHarness();
    parent = await createTestOrganization(db.admin, 'Matriz que crea');
    created = await createTestOrganization(db.admin, 'Empresa creada', { inTenantOf: parent });
  });

  afterAll(async () => {
    if (db) {
      await db.admin.query(`DELETE FROM organization_subsidiaries WHERE subsidiary_organization_id = $1`, [created]);
      await deleteTestOrganizations(db.admin, created, parent);
    }
    await db?.close();
  });

  it("makes a signup's transaction the new company's until it ends, and no other transaction", async () => {
    const seen = await db.app.transaction(async (tx) => {
      const before = await acting(tx);
      await actAsCreatedTenant(tx, created);
      return { before, after: await acting(tx) };
    });
    expect(seen).toEqual({ before: '', after: created });
    expect(await db.app.transaction((tx) => acting(tx))).toBe('');
  });

  it('refuses a transaction that acts for a company, and one that is not a transaction', async () => {
    const claimed = await db.app.transaction(async (tx) => {
      await stampTenantOnTransaction(tx, parent);
      return actAsCreatedTenant(tx, created).then(
        () => 'claimed',
        (error: Error) => error.message,
      );
    });
    expect(claimed).toContain(`acts for company ${parent}`);
    await expect(actAsCreatedTenant(db.app.manager, created)).rejects.toThrow('outside one');
  });

  it("writes a subsidiary's rows as it, then the link as the parent, in the parent's transaction", async () => {
    const outcome = await db.app.transaction(async (tx) => {
      await stampTenantOnTransaction(tx, parent);
      const inside = await actAsTenantWithin(tx, created, () => acting(tx));
      const after = await acting(tx);
      const [link] = await tx.query(
        `INSERT INTO organization_subsidiaries (parent_organization_id, subsidiary_organization_id, ownership)
         VALUES ($1, $2, 100) RETURNING subsidiary_organization_id AS id`,
        [parent, created],
      );
      return { inside, after, linked: Boolean(link?.id) };
    });
    expect(outcome).toEqual({ inside: created, after: parent, linked: true });
  });

  it('refuses the link written as the subsidiary — what a transaction left acting as it used to do', async () => {
    await db.admin.query(`DELETE FROM organization_subsidiaries WHERE subsidiary_organization_id = $1`, [created]);
    const refused = await db.app
      .transaction(async (tx) => {
        await stampTenantOnTransaction(tx, created);
        await tx.query(
          `INSERT INTO organization_subsidiaries (parent_organization_id, subsidiary_organization_id, ownership) VALUES ($1, $2, 100)`,
          [parent, created],
        );
      })
      .then(
        () => 'linked',
        (error: { code?: string }) => error.code,
      );
    expect(refused).toBe('42501');
  });
});
