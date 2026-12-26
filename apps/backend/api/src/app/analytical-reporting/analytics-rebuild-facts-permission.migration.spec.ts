import { DataSource, QueryRunner } from 'typeorm';
import { createTestOrganization, describeWithDb } from '../common/database/testing/integration-db';
import { MigrationProbe, openMigrationProbe } from '../common/database/testing/migration-probe';
import { AnalyticsRebuildFactsPermission1790203200000 } from '../database/migrations/1790203200000-AnalyticsRebuildFactsPermission';

/**
 * Every role that held a permission of the two analytics maintenance routes holds the one of the route
 * that replaced them (AnalyticsRebuildFactsPermission1790203200000, L-15).
 *
 * Runs on a database of its own, migrated to just before this migration: the roles are written there
 * with the old words, the platform's own role as its seed left it, and the migration runs forward, back
 * and forward again, each step in a transaction of its own as TypeORM runs it.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('AnalyticsRebuildFactsPermission migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  let q: QueryRunner;
  let org: string;
  const ids: Record<string, string> = {};
  const migration = new AnalyticsRebuildFactsPermission1790203200000();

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
  const role = async (name: string, permissions: string) =>
    (
      await q.query(`INSERT INTO roles (name, permissions, organization_id, is_system_role) VALUES ($1, $2, $3, false) RETURNING id`, [
        name,
        permissions,
        org,
      ])
    )[0].id as string;
  const stored = async () =>
    Object.fromEntries(
      await Promise.all(
        Object.entries(ids).map(async ([name, id]) => [name, (await q.query(`SELECT permissions FROM roles WHERE id = $1`, [id]))[0].permissions]),
      ),
    );

  const PLATFORM_BEFORE = [
    'platform:extensions:publish',
    'platform:extensions:revoke',
    'platform:extensions:run_arbitrary_code',
    'platform:analytics:rebuild_view',
    'platform:analytics:refresh_view',
  ];
  let platformRest: string[];

  beforeAll(async () => {
    probe = await openMigrationProbe('analytics_rebuild_facts', migration);
    ds = probe.dataSource;
    org = await createTestOrganization(ds, 'QA-l15-rebuild-facts');
    q = ds.createQueryRunner();
    const [operations] = await q.query(`SELECT id, permissions FROM roles WHERE name = 'Platform Operations' AND organization_id IS NULL`);
    ids['platform'] = operations.id;
    const held = (operations.permissions as string).split(',');
    expect(held.slice(0, PLATFORM_BEFORE.length)).toEqual(PLATFORM_BEFORE);
    platformRest = held.slice(PLATFORM_BEFORE.length);
  });

  afterAll(async () => {
    await q?.release();
    await probe?.drop();
  });

  it('up writes the new word where the first old one stood, once, and leaves every other word where it was', async () => {
    await committed(async () => {
      ids['both'] = await role('both', 'reports:view_sales,analytics:manage_views,analytics:query,system:manage_views');
      ids['system'] = await role('system only', 'system:manage_views,billing:view');
      ids['blank'] = await role('blank', 'analytics:query,,analytics:manage_views');
      ids['other'] = await role('other', 'sales:view,invoices:create');
    });

    await committed(() => migration.up(q));

    expect(await stored()).toEqual({
      platform: [
        'platform:extensions:publish',
        'platform:extensions:revoke',
        'platform:extensions:run_arbitrary_code',
        'platform:analytics:rebuild_facts',
        ...platformRest,
      ].join(','),
      both: 'reports:view_sales,analytics:rebuild_facts,analytics:query',
      system: 'analytics:rebuild_facts,billing:view',
      blank: 'analytics:query,analytics:rebuild_facts',
      other: 'sales:view,invoices:create',
    });
    expect(
      (await q.query(`SELECT count(*)::int AS n FROM roles WHERE permissions ~ '(^|,)(analytics:manage_views|system:manage_views|platform:analytics:rebuild_view|platform:analytics:refresh_view)(,|$)'`))[0].n,
    ).toBe(0);
  });

  it('down writes each new word back as both old ones, which reach together what it reaches', async () => {
    await committed(() => migration.down(q));

    expect(await stored()).toEqual({
      platform: [...PLATFORM_BEFORE, ...platformRest].join(','),
      both: 'reports:view_sales,analytics:manage_views,system:manage_views,analytics:query',
      system: 'analytics:manage_views,system:manage_views,billing:view',
      blank: 'analytics:query,analytics:manage_views,system:manage_views',
      other: 'sales:view,invoices:create',
    });
  });

  it('up again: the new words, once each', async () => {
    await committed(() => migration.up(q));

    const after = await stored();
    expect(after['platform'].split(',').filter((p: string) => p.startsWith('platform:analytics:'))).toEqual(['platform:analytics:rebuild_facts']);
    expect(after).toMatchObject({
      both: 'reports:view_sales,analytics:rebuild_facts,analytics:query',
      system: 'analytics:rebuild_facts,billing:view',
      blank: 'analytics:query,analytics:rebuild_facts',
      other: 'sales:view,invoices:create',
    });
  });
});
