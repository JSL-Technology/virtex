import { FiscalSubmissionStatus } from '@virtex/shared/types';
import { FiscalSubmissionReconciler, reconcilerConcurrency } from './fiscal-submission.reconciler';
import { useEnvironment } from '../../config/testing/use-environment';

/**
 * The reconciler's pass for one company (audit 2026-12-13, A-03 and F-02): it reads batch after
 * batch until nothing is due or its time is spent, stops calling an authority it found unreachable,
 * and sends nothing for a company whose credentials the authority refused.
 */
describe('FiscalSubmissionReconciler.reconcileTenant', () => {
  const due = (n: number, from = 0) =>
    Array.from({ length: n }, (_, i) => ({ id: `s-${from + i}`, invoiceId: null, posSaleId: null, status: FiscalSubmissionStatus.PENDING, countryCode: 'DO' }));

  function reconciler(options: { batches: ReturnType<typeof due>[]; suspended?: boolean; unreachableAt?: string }) {
    const processed: string[] = [];
    let call = 0;
    const submissions = {
      findDue: jest.fn(async () => options.batches[call++] ?? []),
      owedBacklogs: jest.fn(async () => []),
      authorityAvailability: jest.fn(async () => null),
      authoritySuspension: jest.fn(async () => (options.suspended ? { since: new Date() } : null)),
      processSubmission: jest.fn(async (id: string) => {
        processed.push(id);
        return id === options.unreachableAt
          ? { status: FiscalSubmissionStatus.CONTINGENCY, contingencySince: new Date(), lastError: null }
          : { status: FiscalSubmissionStatus.ACCEPTED, contingencySince: null, lastError: null };
      }),
      poll: jest.fn(),
    };
    const instance = new FiscalSubmissionReconciler(submissions as never, {} as never, {} as never, {} as never);
    return { instance, submissions, processed };
  }

  it('drains more than one batch in a pass', async () => {
    const { instance, processed } = reconciler({ batches: [due(50), due(50, 50), due(7, 100)] });
    await instance.reconcileTenant('org-1', new Set());
    expect(processed).toHaveLength(107);
  });

  it('sends nothing for a company whose credentials the authority refused', async () => {
    const { instance, processed } = reconciler({ batches: [due(3)], suspended: true });
    await instance.reconcileTenant('org-1', new Set());
    expect(processed).toEqual([]);
  });

  it('stops calling an authority found unreachable, for every company of the pass', async () => {
    const unreachable = new Set<string>();
    const { instance, processed } = reconciler({ batches: [due(10)], unreachableAt: 's-2' });
    await instance.reconcileTenant('org-1', unreachable);
    expect(processed).toEqual(['s-0', 's-1', 's-2']);
    expect(unreachable.has('DO')).toBe(true);

    const other = reconciler({ batches: [due(5)] });
    await other.instance.reconcileTenant('org-2', unreachable);
    expect(other.processed).toEqual([]);
  });

  it('leaves the rest to the next pass once its time is spent', async () => {
    const { instance, processed } = reconciler({ batches: [due(50), due(50, 50)] });
    await instance.reconcileTenant('org-1', new Set(), Date.now() - 1);
    expect(processed).toEqual([]);
  });
});

describe('reconcilerConcurrency', () => {
  const inProcess = useEnvironment();
  it('is four by default, configurable, and bounded', () => {
    expect(reconcilerConcurrency()).toBe(4);
    inProcess({ FISCAL_RECONCILE_CONCURRENCY: '8' });
    expect(reconcilerConcurrency()).toBe(8);
    for (const written of ['500', '0', 'x']) expect(() => inProcess({ FISCAL_RECONCILE_CONCURRENCY: written }).assertComplete()).toThrow(/FISCAL_RECONCILE_CONCURRENCY/);
  });
});
