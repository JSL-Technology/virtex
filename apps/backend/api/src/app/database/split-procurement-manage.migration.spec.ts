import { DataSource } from 'typeorm';
import { PERMISSION_ALIASES } from '@virtex/shared/types';
import {
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openTestDataSource,
} from '../common/database/testing/integration-db';
import { SplitProcurementManage1790140300000 } from './migrations/1790140300000-SplitProcurementManage';

/**
 * ARQ-10: every stored role holding `procurement:manage` is rewritten into the six per-resource
 * permissions, in place, keeping its other permissions and their order; `down` collapses only a
 * role that holds all six and never widens one that holds a subset.
 */
// AUDIT-005: administrator by design — runs a migration's `up` and `down`, which only the schema owner runs in production.
describeWithDb('SplitProcurementManage migration', () => {
  let ds: DataSource;
  let org: string;
  const SIX = [
    'requisitions:manage',
    'purchase_orders:manage',
    'goods_receipts:manage',
    'rfqs:manage',
    'purchase_agreements:manage',
    'landed_costs:manage',
  ];

  const role = async (name: string, permissions: string) => {
    const [row] = await ds.query(
      `INSERT INTO roles (name, permissions, organization_id, is_system_role) VALUES ($1, $2, $3, false) RETURNING id`,
      [name, permissions, org],
    );
    return row.id as string;
  };
  const read = async (id: string) => (await ds.query(`SELECT permissions FROM roles WHERE id = $1`, [id]))[0].permissions as string;
  const run = async (dir: 'up' | 'down') => {
    const runner = ds.createQueryRunner();
    try {
      await new SplitProcurementManage1790140300000()[dir](runner);
    } finally {
      await runner.release();
    }
  };

  beforeAll(async () => {
    ds = await openTestDataSource();
    org = await createTestOrganization(ds, 'QA-arq10-roles');
  });
  afterAll(async () => {
    await ds.query(`DELETE FROM roles WHERE organization_id = $1`, [org]);
    await dropTestOrganization(ds, org);
  });

  it('the migration and the runtime alias say the same thing', () => {
    expect([...PERMISSION_ALIASES['procurement:manage']]).toEqual(SIX);
  });

  it('up: replaces the word in place, keeps the rest, collapses duplicates, leaves other roles alone', async () => {
    const buyer = await role('buyer', 'procurement:view,procurement:manage,bills:view');
    const both = await role('both', 'goods_receipts:manage,procurement:manage');
    const only = await role('only', 'procurement:manage');
    const other = await role('other', 'sales:view,invoices:create');

    await run('up');

    expect(await read(buyer)).toBe(['procurement:view', ...SIX, 'bills:view'].join(','));
    // The receipts permission already held keeps its first position and is not repeated.
    expect(await read(both)).toBe(['goods_receipts:manage', ...SIX.filter((p) => p !== 'goods_receipts:manage')].join(','));
    expect(await read(only)).toBe(SIX.join(','));
    expect(await read(other)).toBe('sales:view,invoices:create');

    // Idempotent: nothing left to rewrite.
    await run('up');
    expect(await read(buyer)).toBe(['procurement:view', ...SIX, 'bills:view'].join(','));
  });

  it('down: all six collapse back; a subset is removed, never widened', async () => {
    const full = await role('full', ['procurement:view', ...SIX, 'bills:view'].join(','));
    const clerk = await role('clerk', 'procurement:view,goods_receipts:manage');
    const other = await role('other2', 'sales:view');

    await run('down');

    expect(await read(full)).toBe('procurement:view,procurement:manage,bills:view');
    expect(await read(clerk)).toBe('procurement:view');
    expect(await read(other)).toBe('sales:view');
  });
});
