import { DataSource, QueryRunner } from 'typeorm';
import { PERMISSIONS } from '@virtex/shared/types';
import { createTestOrganization, describeWithDb } from '../common/database/testing/integration-db';
import { MigrationProbe, openMigrationProbe } from '../common/database/testing/migration-probe';
import { Role } from './entities/role.entity';
import { SplitProcurementManage1790140300000 } from '../database/migrations/1790140300000-SplitProcurementManage';
import { REPLACEMENTS } from '../database/migrations/support/previous-version-permissions-1790140300000';

/**
 * ARQ-10: `procurement:manage` becomes six per-resource permissions, stored compact — the word while
 * a role holds all six, which is what the previous version checks. `down` keeps the word and never
 * widens a role that holds a subset. ProcurementManageRetired1790202800000 later writes every role as
 * the six; its spec reads them through the entity, as this version does.
 *
 * Runs on a database of its own, migrated to just before this migration: it writes the roles as the
 * old vocabulary held them and runs the migration forward, back and forward again.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('SplitProcurementManage migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  let q: QueryRunner;
  let org: string;
  const migration = new SplitProcurementManage1790140300000();
  const SIX = [
    'requisitions:manage',
    'purchase_orders:manage',
    'goods_receipts:manage',
    'rfqs:manage',
    'purchase_agreements:manage',
    'landed_costs:manage',
  ];

  const role = async (name: string, permissions: string) =>
    (
      await q.query(`INSERT INTO roles (name, permissions, organization_id, is_system_role) VALUES ($1, $2, $3, false) RETURNING id`, [
        name,
        permissions,
        org,
      ])
    )[0].id as string;
  const stored = async (id: string) => (await q.query(`SELECT permissions FROM roles WHERE id = $1`, [id]))[0].permissions as string;

  beforeAll(async () => {
    probe = await openMigrationProbe('split_procurement_manage', migration);
    ds = probe.dataSource;
    org = await createTestOrganization(ds, 'QA-arq10-roles');
    q = ds.createQueryRunner();
    await q.startTransaction();
  });

  afterAll(async () => {
    if (q?.isTransactionActive) await q.rollbackTransaction();
    await q?.release();
    await probe?.drop();
  });

  let ids: Record<string, string>;

  it('the six of the migration are the six of the vocabulary', () => {
    expect([...REPLACEMENTS]).toEqual(SIX);
    expect([
      PERMISSIONS.REQUISITIONS_MANAGE,
      PERMISSIONS.PURCHASE_ORDERS_MANAGE,
      PERMISSIONS.GOODS_RECEIPTS_MANAGE,
      PERMISSIONS.RFQS_MANAGE,
      PERMISSIONS.PURCHASE_AGREEMENTS_MANAGE,
      PERMISSIONS.LANDED_COSTS_MANAGE,
    ]).toEqual(SIX);
  });

  it('up: nothing is rewritten — the word stays, and all six granted by hand become it', async () => {
    ids = {
      buyer: await role('buyer', 'procurement:view,procurement:manage,bills:view'),
      other: await role('other', 'sales:view,invoices:create'),
      // Granted by hand before the split: all six, which are the word.
      byHand: await role('by hand', ['sales:view', ...SIX].join(',')),
    };

    await migration.up(q);

    expect(await stored(ids['buyer'])).toBe('procurement:view,procurement:manage,bills:view');
    expect(await stored(ids['other'])).toBe('sales:view,invoices:create');
    expect(await stored(ids['byHand'])).toBe('sales:view,procurement:manage');
  });

  it('up: whoever writes a role, all six are stored as the word and a subset as itself', async () => {
    // As this version's roles screen saves them: through the entity.
    const repo = q.manager.getRepository(Role);
    const full = await repo.save(repo.create({ name: 'full', permissions: ['procurement:view', ...SIX], organizationId: org, isSystemRole: false }));
    const clerk = await repo.save(
      repo.create({ name: 'clerk', permissions: ['procurement:view', 'goods_receipts:manage'], organizationId: org, isSystemRole: false }),
    );
    expect(await stored(full.id)).toBe('procurement:view,procurement:manage');
    expect(await stored(clerk.id)).toBe('procurement:view,goods_receipts:manage');

    // As a raw writer does: the word beside some of the six is the word, once, where the first stood.
    const both = await role('both', 'goods_receipts:manage,procurement:manage,bills:view');
    expect(await stored(both)).toBe('procurement:manage,bills:view');
    ids['clerk'] = clerk.id;
    ids['full'] = full.id;
  });

  it('down: the word stays; a subset is removed, never widened', async () => {
    await migration.down(q);

    expect(await stored(ids['full'])).toBe('procurement:view,procurement:manage');
    expect(await stored(ids['clerk'])).toBe('procurement:view');
    expect(await stored(ids['other'])).toBe('sales:view,invoices:create');

    // And forward again.
    await migration.up(q);
    expect(await stored(ids['full'])).toBe('procurement:view,procurement:manage');
  });
});
