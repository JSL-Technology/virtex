import { DataSource, QueryRunner } from 'typeorm';
import { createTestOrganization, describeWithDb } from '../common/database/testing/integration-db';
import { MigrationProbe, openMigrationProbe } from '../common/database/testing/migration-probe';
import { Role } from './entities/role.entity';
import { ProcurementManageRetired1790202800000 } from '../database/migrations/1790202800000-ProcurementManageRetired';

/**
 * A role stores the permissions it holds (ProcurementManageRetired1790202800000). Up writes every role
 * that stored the retired `procurement:manage` as the six it stood for, where it stood, and retires
 * the trigger that kept them compact; down stores them compact again.
 *
 * Runs on a database of its own, migrated to just before this migration: the roles are written there
 * with the trigger in place, as SplitProcurementManage1790140300000 left them, and the migration runs
 * forward, back and forward again, each step in a transaction of its own as TypeORM runs it.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('ProcurementManageRetired migration', () => {
  jest.setTimeout(120_000);

  const SIX = [
    'requisitions:manage',
    'purchase_orders:manage',
    'goods_receipts:manage',
    'rfqs:manage',
    'purchase_agreements:manage',
    'landed_costs:manage',
  ];

  let probe: MigrationProbe;
  let ds: DataSource;
  let q: QueryRunner;
  let org: string;
  const ids: Record<string, string> = {};
  const migration = new ProcurementManageRetired1790202800000();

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
  const compactKeeper = async () =>
    (
      await q.query(
        `SELECT (SELECT count(*)::int FROM pg_proc WHERE proname = 'virtex_roles_store_compact_permissions') AS "functions",
                (SELECT count(*)::int FROM pg_trigger WHERE tgname = 'tg_roles_store_compact_permissions') AS "triggers"`,
      )
    )[0];

  const EXPANDED = {
    buyer: ['procurement:view', ...SIX, 'bills:view'].join(','),
    byHand: ['sales:view', ...SIX].join(','),
    besideOne: ['goods_receipts:manage', ...SIX.filter((p) => p !== 'goods_receipts:manage'), 'bills:view'].join(','),
    blank: [...SIX, 'bills:view'].join(','),
    clerk: 'procurement:view,goods_receipts:manage',
    other: 'sales:view,invoices:create',
  };
  const COMPACT = {
    buyer: 'procurement:view,procurement:manage,bills:view',
    byHand: 'sales:view,procurement:manage',
    besideOne: 'procurement:manage,bills:view',
    blank: 'procurement:manage,bills:view',
    clerk: 'procurement:view,goods_receipts:manage',
    other: 'sales:view,invoices:create',
  };

  beforeAll(async () => {
    probe = await openMigrationProbe('procurement_manage_retired', migration);
    ds = probe.dataSource;
    org = await createTestOrganization(ds, 'QA-arq10-retired');
    q = ds.createQueryRunner();
  });

  afterAll(async () => {
    await q?.release();
    await probe?.drop();
  });

  it('up writes the word as the six, in its place and once each, and retires the trigger', async () => {
    await committed(async () => {
      ids['buyer'] = await role('buyer', 'procurement:view,procurement:manage,bills:view');
      // All six granted by hand: the trigger stores the word.
      ids['byHand'] = await role('by hand', ['sales:view', ...SIX].join(','));
      ids['clerk'] = await role('clerk', 'procurement:view,goods_receipts:manage');
      ids['other'] = await role('other', 'sales:view,invoices:create');
      // Written past the trigger: the word beside one of the six it stands for, and a blank.
      await q.query(`ALTER TABLE roles DISABLE TRIGGER tg_roles_store_compact_permissions`);
      ids['besideOne'] = await role('beside one', 'goods_receipts:manage,procurement:manage,bills:view');
      ids['blank'] = await role('blank', 'procurement:manage,,bills:view');
      await q.query(`ALTER TABLE roles ENABLE TRIGGER tg_roles_store_compact_permissions`);
    });
    expect((await stored())['byHand']).toBe('sales:view,procurement:manage');

    await committed(() => migration.up(q));

    expect(await stored()).toEqual(EXPANDED);
    expect(await compactKeeper()).toEqual({ functions: 0, triggers: 0 });
    // As this version reads a role: what it stores.
    expect((await q.manager.findOneByOrFail(Role, { id: ids['buyer'] })).permissions).toEqual(['procurement:view', ...SIX, 'bills:view']);
    // And as it writes one: all six stay six.
    await committed(async () => {
      const repo = q.manager.getRepository(Role);
      ids['full'] = (await repo.save(repo.create({ name: 'full', permissions: ['procurement:view', ...SIX], organizationId: org, isSystemRole: false }))).id;
    });
    expect((await stored())['full']).toBe(['procurement:view', ...SIX].join(','));
  });

  it('down stores them compact again, and the trigger keeps them so', async () => {
    await committed(() => migration.down(q));

    expect(await compactKeeper()).toEqual({ functions: 1, triggers: 1 });
    expect(await stored()).toEqual({ ...COMPACT, full: 'procurement:view,procurement:manage' });
    await committed(() => q.query(`UPDATE roles SET permissions = $2 WHERE id = $1`, [ids['other'], ['sales:view', ...SIX].join(',')]));
    expect((await stored())['other']).toBe('sales:view,procurement:manage');
    await committed(() => q.query(`UPDATE roles SET permissions = 'sales:view,invoices:create' WHERE id = $1`, [ids['other']]));
  });

  it('up again: every role as the six, and no trigger', async () => {
    await committed(() => migration.up(q));
    expect(await stored()).toEqual({ ...EXPANDED, besideOne: [...SIX, 'bills:view'].join(','), full: ['procurement:view', ...SIX].join(',') });
    expect(await compactKeeper()).toEqual({ functions: 0, triggers: 0 });
  });
});
