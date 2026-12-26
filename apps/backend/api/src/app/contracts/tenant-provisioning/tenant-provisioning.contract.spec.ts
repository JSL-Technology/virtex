import {
  ProvisionedTenant,
  TenantProvisioningPhase,
  TenantProvisioningRegistry,
  TenantProvisioningStep,
} from './tenant-provisioning.contract';

const TENANT: ProvisionedTenant = { id: 'org-1', countryCode: 'DO', fiscalRegionId: 'region-do' };
const MANAGER = {} as never;

function step(
  stepName: string,
  phase: TenantProvisioningPhase,
  order: number,
  provision: TenantProvisioningStep['provision'] = async () => undefined,
): TenantProvisioningStep {
  return { stepName, phase, order, provision };
}

/**
 * The seam that lets Identity create a company without importing Configuration or Accounting
 * (ARQ-01). What it must guarantee is what the direct calls guaranteed: the steps run in a fixed
 * order, on the caller's transaction, and a failure rolls the company back.
 */
describe('TenantProvisioningRegistry', () => {
  let registry: TenantProvisioningRegistry;

  beforeEach(() => {
    registry = new TenantProvisioningRegistry();
    jest.spyOn(registry['logger'], 'error').mockImplementation(() => undefined);
  });

  it('runs a phase in declared order, whatever order the modules registered in', async () => {
    const ran: string[] = [];
    const record = (name: string) => async () => void ran.push(name);
    // Registered as a module load order could leave them: the books before the chart.
    registry.register(step('books', TenantProvisioningPhase.FISCAL_PACKAGE, 300, record('books')));
    registry.register(step('taxes', TenantProvisioningPhase.FISCAL_PACKAGE, 100, record('taxes')));
    registry.register(step('chart', TenantProvisioningPhase.FISCAL_PACKAGE, 200, record('chart')));

    await registry.provision(TenantProvisioningPhase.FISCAL_PACKAGE, TENANT, MANAGER);

    expect(ran).toEqual(['taxes', 'chart', 'books']);
  });

  it('runs only the steps of the phase asked for', async () => {
    const structure = jest.fn(async () => undefined);
    const fiscal = jest.fn(async () => undefined);
    registry.register(step('segments', TenantProvisioningPhase.STRUCTURE, 100, structure));
    registry.register(step('taxes', TenantProvisioningPhase.FISCAL_PACKAGE, 100, fiscal));

    await registry.provision(TenantProvisioningPhase.STRUCTURE, TENANT, MANAGER);

    expect(structure).toHaveBeenCalledWith(TENANT, MANAGER);
    expect(fiscal).not.toHaveBeenCalled();
  });

  it('stops at the first failing step and rethrows, so the transaction rolls the company back', async () => {
    const after = jest.fn(async () => undefined);
    registry.register(
      step('chart', TenantProvisioningPhase.FISCAL_PACKAGE, 200, async () => {
        throw new Error('account segment mismatch');
      }),
    );
    registry.register(step('books', TenantProvisioningPhase.FISCAL_PACKAGE, 300, after));

    await expect(registry.provision(TenantProvisioningPhase.FISCAL_PACKAGE, TENANT, MANAGER)).rejects.toThrow(
      'account segment mismatch',
    );
    expect(after).not.toHaveBeenCalled();
  });

  /**
   * An application assembled without the modules that set a company up would otherwise create
   * companies with no chart and no books — the empty tenant `verify:provisioning` exists to catch.
   */
  it('fails closed when nothing is registered for the phase', async () => {
    await expect(registry.provision(TenantProvisioningPhase.FISCAL_PACKAGE, TENANT, MANAGER)).rejects.toThrow(
      /No tenant provisioning step/,
    );
  });

  it('registers a step once however many times its module initialises', () => {
    const s = step('taxes', TenantProvisioningPhase.FISCAL_PACKAGE, 100);
    registry.register(s);
    registry.register(s);
    expect(registry.stepsOf(TenantProvisioningPhase.FISCAL_PACKAGE)).toHaveLength(1);
  });
});
