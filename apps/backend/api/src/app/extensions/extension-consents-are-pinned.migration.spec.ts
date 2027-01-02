import { DataSource, QueryRunner } from 'typeorm';
import { createTestOrganization, describeWithDb } from '../common/database/testing/integration-db';
import { MigrationProbe, openMigrationProbe } from '../common/database/testing/migration-probe';
import { ExtensionConsentsArePinned1790203500000 } from '../database/migrations/1790203500000-ExtensionConsentsArePinned';

/**
 * A tenant's consent always names the version it consented to (ExtensionConsentsArePinned1790203500000,
 * L-6).
 *
 * Runs on a database of its own, migrated to just before this migration: consents are written there
 * without a pin, as ExtensionCatalogueOwnership1789006500000 left the ones that existed, and the
 * migration runs forward, back and forward again, each step in a transaction of its own as TypeORM
 * runs it.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('ExtensionConsentsArePinned migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  let q: QueryRunner;
  let org: string;
  const ids: Record<string, string> = {};
  const migration = new ExtensionConsentsArePinned1790203500000();

  const committed = async (work: () => Promise<unknown>) => {
    await q.startTransaction();
    try {
      await work();
      await q.commitTransaction();
    } catch (error) {
      await q.rollbackTransaction();
      throw error;
    }
  };
  const plugin = async (name: string) => (await q.query(`INSERT INTO plugins (name) VALUES ($1) RETURNING id`, [name]))[0].id as string;
  const version = async (pluginId: string, label: string, createdAt: string) =>
    (
      await q.query(`INSERT INTO plugin_versions ("pluginId", version, code, "createdAt") VALUES ($1, $2, 'log("hi")', $3) RETURNING id`, [
        pluginId,
        label,
        createdAt,
      ])
    )[0].id as string;
  const consent = async (pluginId: string, pin: string | null) =>
    (
      await q.query(`INSERT INTO plugin_tenant_consents (organization_id, "pluginId", consented_version_id) VALUES ($1, $2, $3) RETURNING id`, [
        org,
        pluginId,
        pin,
      ])
    )[0].id as string;
  const pinOf = async (id: string) => (await q.query(`SELECT consented_version_id AS pin FROM plugin_tenant_consents WHERE id = $1`, [id]))[0]?.pin;
  const shape = async () =>
    (
      await q.query(`
        SELECT (SELECT is_nullable FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'plugin_tenant_consents' AND column_name = 'consented_version_id') AS "nullable",
               (SELECT confdeltype FROM pg_constraint WHERE conname = 'FK_plugin_consent_consented_version') AS "onDelete"`)
    )[0];
  const refused = (write: Promise<unknown>) => write.then(() => 'accepted', (error: { code?: string }) => error.code);

  beforeAll(async () => {
    probe = await openMigrationProbe('extension_consents_pinned', migration);
    ds = probe.dataSource;
    org = await createTestOrganization(ds, 'QA-l6-consents');
    q = ds.createQueryRunner();
  });

  afterAll(async () => {
    await q?.release();
    await probe?.drop();
  });

  it('stops on a consent of an extension with no version, changing nothing', async () => {
    let empty = '';
    await committed(async () => {
      empty = await plugin('qa-l6-empty');
      await consent(empty, null);
    });
    await expect(committed(() => migration.up(q))).rejects.toThrow(/1 consent\(s\) belong to an extension with no version/);
    expect(await shape()).toEqual({ nullable: 'YES', onDelete: 'n' });
    await committed(() => q.query(`DELETE FROM plugins WHERE id = $1`, [empty]));
  });

  it('up pins each consent to the newest version, keeps every pin, and holds the version a tenant runs', async () => {
    await committed(async () => {
      ids['plugin'] = await plugin('qa-l6-demo');
      ids['v1'] = await version(ids['plugin'], '1.0.0', '2026-01-01');
      ids['v2'] = await version(ids['plugin'], '2.0.0', '2026-02-01');
      ids['unpinned'] = await consent(ids['plugin'], null);
      ids['other plugin'] = await plugin('qa-l6-other');
      ids['other v1'] = await version(ids['other plugin'], '1.0.0', '2026-01-01');
      ids['pinned'] = await consent(ids['other plugin'], ids['other v1']);
    });

    await committed(() => migration.up(q));

    expect(await pinOf(ids['unpinned'])).toBe(ids['v2']);
    expect(await pinOf(ids['pinned'])).toBe(ids['other v1']);
    expect(await shape()).toEqual({ nullable: 'NO', onDelete: 'a' });
    // A consent without a pin, and deleting the version a tenant runs, are refused now.
    await committed(async () => {
      expect(await refused(consent(ids['plugin'], null))).toBe('23502');
    });
    await committed(async () => {
      expect(await refused(q.query(`DELETE FROM plugin_versions WHERE id = $1`, [ids['v2']]))).toBe('23503');
    });
    // A version nobody runs still goes.
    await committed(() => q.query(`DELETE FROM plugin_versions WHERE id = $1`, [ids['v1']]));
  });

  it('deleting an extension still takes its versions and consents with it, in one statement', async () => {
    let gone = '';
    let consentId = '';
    await committed(async () => {
      gone = await plugin('qa-l6-gone');
      consentId = await consent(gone, await version(gone, '1.0.0', '2026-01-01'));
    });
    await committed(() => q.query(`DELETE FROM plugins WHERE id = $1`, [gone]));
    expect(await pinOf(consentId)).toBeUndefined();
  });

  it('down makes the pin optional and SET NULL again, keeping every pin', async () => {
    await committed(() => migration.down(q));
    expect(await shape()).toEqual({ nullable: 'YES', onDelete: 'n' });
    expect(await pinOf(ids['unpinned'])).toBe(ids['v2']);
  });

  it('up again: required, and held', async () => {
    await committed(() => migration.up(q));
    expect(await shape()).toEqual({ nullable: 'NO', onDelete: 'a' });
    expect(await pinOf(ids['unpinned'])).toBe(ids['v2']);
  });
});
