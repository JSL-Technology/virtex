import type { EntityManager } from 'typeorm';
import { actAsTenantWithin } from './tenant-job';

/**
 * What `actAsTenantWithin` does when giving the transaction back its tenant fails (AUDIT-007).
 * The setting is transaction-local, so the only question is whether the caller can go on using a
 * transaction that still acts as somebody else — which these pin at the unit level; the happy path
 * runs against PostgreSQL in `billing-state.integration.spec.ts`.
 */
function managerWhoseRestore(fails: Error | null) {
  let calls = 0;
  return {
    queryRunner: { isTransactionActive: true },
    query: jest.fn(async (sql: string) => {
      if (sql.includes('current_setting')) return [{ previous: 'caller-org' }];
      calls++;
      // First set_config stamps the tenant; the second one is the restore.
      if (calls === 2 && fails) throw fails;
      return [];
    }),
  } as unknown as EntityManager;
}

describe('actAsTenantWithin when the work fails', () => {
  const boom = new Error('work failed');

  it('restores the caller’s tenant and rethrows the work’s own error', async () => {
    const manager = managerWhoseRestore(null);
    await expect(actAsTenantWithin(manager, 'other-org', async () => { throw boom; })).rejects.toBe(boom);
    expect((manager.query as jest.Mock).mock.calls.at(-1)).toEqual([expect.stringContaining('set_config'), ['caller-org']]);
  });

  it('reports the work’s error when the transaction was already aborted, since the rollback discards the setting', async () => {
    const aborted = Object.assign(new Error('current transaction is aborted'), { code: '25P02' });
    await expect(actAsTenantWithin(managerWhoseRestore(aborted), 'other-org', async () => { throw boom; })).rejects.toBe(boom);
  });

  it('never swallows any other restore failure: the transaction may still be acting as the other tenant', async () => {
    const lost = Object.assign(new Error('connection terminated'), { code: '57P01' });
    const failure = await actAsTenantWithin(managerWhoseRestore(lost), 'other-org', async () => { throw boom; }).catch((e) => e);
    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).errors).toEqual([boom, lost]);
  });
});
