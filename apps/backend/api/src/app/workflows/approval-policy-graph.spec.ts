import { semanticIssues, structuralIssues } from '../workflow-engine/validation/workflow-graph.validator';
import { applicableSteps, compileApprovalPolicy, PolicyStep, stepOrderOf } from './approval-policy-graph';
import { policyGraph } from '../database/migrations/support/approval-runs-1790133900000';

const ROLE = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const CHAIN: PolicyStep[] = [
  // Stored out of order: the chain is the one its `order` says.
  { order: 3, minAmount: 5000, roleId: ROLE(3) },
  { order: 1, minAmount: 0, roleId: ROLE(1) },
  { order: 2, minAmount: 1000.5, roleId: ROLE(2) },
];

describe('an approval policy as a process', () => {
  it('is a graph the designer would publish without an error', () => {
    const graph = compileApprovalPolicy(CHAIN);
    const roles = new Set(CHAIN.map((step) => step.roleId));
    expect(structuralIssues(graph, { mode: 'manual' })).toEqual([]);
    const issues = semanticIssues(graph, { mode: 'manual' }, {
      actionParams: () => undefined,
      actionOutcomes: () => undefined,
      actionWrites: () => [],
      isKnownEvent: () => false,
      eventFields: () => undefined,
      userIds: new Set(),
      roleIds: roles,
      allowHttpWebhooks: false,
    } as never);
    expect(issues.filter((issue) => issue.severity === 'error')).toEqual([]);
  });

  it.each([
    [0, [1]],
    [1000.49, [1]],
    // The threshold is reached at the amount itself, to the cent.
    [1000.5, [1, 2]],
    [4999.999, [1, 2, 3]],
    [5000, [1, 2, 3]],
  ])('sends %p through the steps %p', (amount, expected) => {
    expect(applicableSteps(CHAIN, amount).map((step) => step.order)).toEqual(expected);
  });

  it('excludes whoever raised the document from every step', () => {
    const steps = compileApprovalPolicy(CHAIN).nodes.filter((node) => stepOrderOf(node.id) !== null);
    expect(steps.map((node) => node.config)).toEqual([1, 2, 3].map((n) => ({ assigneeRoleId: ROLE(n), excludeStarter: true })));
  });

  it('is the graph the migration wrote for the requests that already existed', () => {
    expect(policyGraph(CHAIN)).toEqual(JSON.parse(JSON.stringify(compileApprovalPolicy(CHAIN))));
  });
});
