import { LegacyDecision, LegacyRequest, LegacyStep, openStepOf, runOf, stepsEverUsed } from './approval-runs-1790133900000';

const POLICY: LegacyStep[] = [
  { order: 1, minAmount: 0, roleId: 'accountant' },
  { order: 3, minAmount: 5000, roleId: 'cfo' },
];
const NOW = new Date('2026-12-22T00:00:00Z');
const request = (changes: Partial<LegacyRequest>): LegacyRequest => ({
  id: 'r',
  organizationId: 'o',
  documentId: 'd',
  documentType: 'VENDOR_BILL',
  status: 'PENDING',
  currentStep: 1,
  policyId: 'p',
  requestedByUserId: 'submitter',
  amount: 9000,
  resolvedAt: null,
  ...changes,
});
const decision = (stepOrder: number, day: number, changes: Partial<LegacyDecision> = {}): LegacyDecision => ({
  requestId: 'r',
  stepOrder,
  roleId: null,
  actorUserId: `approver-${stepOrder}`,
  decision: 'APPROVED',
  comment: null,
  createdAt: new Date(Date.UTC(2026, 10, day)),
  ...changes,
});

describe('a former approval request as a run', () => {
  it('waits on the step it was on, with the earlier decisions behind it', () => {
    const run = runOf(request({ currentStep: 3 }), [decision(1, 4)], POLICY, NOW);
    expect(run).toMatchObject({ status: 'RUNNING', result: null, completedAt: null });
    expect(run.tokens).toEqual([expect.objectContaining({ nodeId: 'step-3', state: 'waiting', waitKind: 'task' })]);
    expect(run.tasks.map((task) => [task.nodeId, task.status, task.roleId])).toEqual([
      ['step-1', 'COMPLETED', 'accountant'],
      ['step-3', 'OPEN', 'cfo'],
    ]);
  });

  it('gives somebody to decide it to a request whose step was deleted from the policy', () => {
    expect(openStepOf(request({ currentStep: 2 }), POLICY)?.order).toBe(3);
    // Nothing after it that its amount reaches: the last step that does.
    expect(openStepOf(request({ currentStep: 2, amount: 100 }), POLICY)?.order).toBe(1);
    expect(() => runOf(request({ currentStep: 2 }), [], [], NOW)).toThrow('its policy has no steps');
  });

  it('keeps who decided, when, and why, on a resolved one', () => {
    const run = runOf(
      request({ status: 'REJECTED', resolvedAt: new Date(Date.UTC(2026, 10, 3)) }),
      [decision(1, 3, { decision: 'REJECTED', comment: 'Sin soporte' })],
      POLICY,
      NOW,
    );
    expect(run).toMatchObject({ status: 'COMPLETED', result: 'rejected', completedAt: new Date(Date.UTC(2026, 10, 3)) });
    expect(run.tasks).toEqual([expect.objectContaining({ outcome: 'reject', actorUserId: 'approver-1', comment: 'Sin soporte' })]);
    expect(run.context).toMatchObject({ amount: 9000, lastOutcome: 'reject', lastComment: 'Sin soporte' });
  });

  it('draws the steps its past decisions were taken on, even if the policy no longer has them', () => {
    expect(stepsEverUsed(POLICY, [decision(2, 1, { roleId: 'treasurer' })]).map((step) => [step.order, step.roleId])).toEqual([
      [1, 'accountant'],
      [2, 'treasurer'],
      [3, 'cfo'],
    ]);
  });
});
