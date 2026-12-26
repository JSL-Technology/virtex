import { forEachTenant } from './tenant-job';
import { fakeTenantDataSource } from './testing';
import { CellStatus, SubscriberOrganizationStatus, TenantStatus, type CompanyPlacement } from './placement';

/** Where the control plane places a fake company: in service unless told otherwise. */
const placed = (legalEntityId: string, overrides: Partial<CompanyPlacement> = {}): CompanyPlacement => ({
  legalEntityId,
  tenantId: `tenant-${legalEntityId}`,
  tenantStatus: TenantStatus.ACTIVE,
  cellCode: 'primary',
  cellStatus: CellStatus.ACTIVE,
  subscriberOrganizationId: `customer-${legalEntityId}`,
  organizationStatus: SubscriberOrganizationStatus.ACTIVE,
  ...overrides,
});

/**
 * The data source the job is given: the application's tenant-connection double, whose listing
 * answers the placements the control plane reads (`readPlacements`). Its cleanup is the real one,
 * so a connection that came back dirty shows in `discarded` — the hand-made runner this replaced
 * answered `undefined` to the read-back, and every unit of work was discarded unseen.
 */
function fakeDataSource(placements: CompanyPlacement[], state = { initialized: true }) {
  const dataSource = fakeTenantDataSource({ query: async () => placements }, state);
  sources.push(dataSource);
  return { dataSource, state };
}
const sources: Array<ReturnType<typeof fakeTenantDataSource>> = [];
afterEach(() => {
  for (const source of sources.splice(0)) expect(source.discarded).toEqual([]);
});

/** A job over every company visits only the ones the control plane lets this cell serve. */
describe('forEachTenant', () => {
  it('stops at shutdown instead of failing every company left, one by one', async () => {
    const { dataSource, state } = fakeDataSource(['a', 'b', 'c', 'd'].map((id) => placed(id)));
    const seen: string[] = [];
    const errors: string[] = [];

    await forEachTenant(
      dataSource,
      async (organizationId) => {
        seen.push(organizationId);
        if (organizationId === 'b') state.initialized = false; // `app.close()` while the job runs
      },
      ['a', 'b', 'c', 'd'],
      (organizationId) => errors.push(organizationId),
    );

    expect(seen).toEqual(['a', 'b']);
    expect(errors).toEqual([]);
  });

  it('works on several companies at once when asked, never more than the bound, each exactly once', async () => {
    const ids = Array.from({ length: 9 }, (_, i) => `c${i}`);
    const { dataSource } = fakeDataSource(ids.map((id) => placed(id)));
    const seen: string[] = [];
    let running = 0;
    let peak = 0;
    await forEachTenant(
      dataSource,
      async (organizationId) => {
        running += 1;
        peak = Math.max(peak, running);
        await new Promise((resolve) => setTimeout(resolve, 5));
        seen.push(organizationId);
        running -= 1;
      },
      undefined,
      undefined,
      () => undefined,
      { concurrency: 3 },
    );
    expect([...seen].sort()).toEqual([...ids].sort());
    expect(peak).toBe(3);
  });

  it('leaves out a suspended, closed or moving tenant and a suspended customer, and says so once', async () => {
    const { dataSource } = fakeDataSource([
      placed('served'),
      placed('suspended', { tenantStatus: TenantStatus.SUSPENDED }),
      placed('moving', { tenantStatus: TenantStatus.MOVING }),
      placed('closed', { tenantStatus: TenantStatus.CLOSED }),
      placed('customer-suspended', { organizationStatus: SubscriberOrganizationStatus.SUSPENDED }),
      // A draining cell still serves the tenants it hosts until they move.
      placed('draining', { cellStatus: CellStatus.DRAINING }),
    ]);
    const seen: string[] = [];
    const reports: Array<ReadonlyArray<{ organizationId: string; reason: string }>> = [];

    await forEachTenant(dataSource, async (organizationId) => void seen.push(organizationId), undefined, undefined, (skipped) =>
      reports.push(skipped),
    );

    expect(seen).toEqual(['served', 'draining']);
    expect(reports).toEqual([
      [
        { organizationId: 'suspended', reason: 'tenant_suspended' },
        { organizationId: 'moving', reason: 'tenant_moving' },
        { organizationId: 'closed', reason: 'tenant_closed' },
        { organizationId: 'customer-suspended', reason: 'organization_suspended' },
      ],
    ]);
  });

  it('holds a named run to the same rule, keeps the order asked for, and names a company nobody knows', async () => {
    const { dataSource } = fakeDataSource([placed('a'), placed('b', { tenantStatus: TenantStatus.SUSPENDED }), placed('c')]);
    const seen: string[] = [];
    const reports: Array<ReadonlyArray<{ organizationId: string; reason: string }>> = [];

    await forEachTenant(dataSource, async (organizationId) => void seen.push(organizationId), ['c', 'b', 'ghost', 'a'], undefined, (skipped) =>
      reports.push(skipped),
    );

    expect(seen).toEqual(['c', 'a']);
    expect(reports).toEqual([
      [
        { organizationId: 'b', reason: 'tenant_suspended' },
        { organizationId: 'ghost', reason: 'unknown_company' },
      ],
    ]);
  });

  it('says nothing when every company may be served', async () => {
    const { dataSource } = fakeDataSource([placed('a')]);
    const onSkip = jest.fn();
    await forEachTenant(dataSource, async () => undefined, undefined, undefined, onSkip);
    expect(onSkip).not.toHaveBeenCalled();
  });
});
