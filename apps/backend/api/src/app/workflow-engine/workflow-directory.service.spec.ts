import { DataSource } from 'typeorm';
import { describeWithDb, openTestDataSource } from '../common/database/testing/integration-db';
import { TwoCompanies } from '../roles/contracts/testing/two-companies.fixture';
import { WorkflowDirectoryService, roleHolds } from './workflow-directory.service';

/**
 * Who a workflow may give a task to. It used to count what somebody may do in ANOTHER company: they
 * were offered tasks here, and told about the documents of runs that failed (FU-31).
 */
describeWithDb('the people and roles a workflow sees', () => {
  let ds: DataSource;
  let two: TwoCompanies;
  let directory: WorkflowDirectoryService;

  beforeAll(async () => {
    ds = await openTestDataSource();
    two = await new TwoCompanies(ds).create();
    directory = new WorkflowDirectoryService(ds);
  });

  afterAll(async () => {
    if (!ds?.isInitialized) return;
    await two?.remove();
    await ds.destroy();
  });

  it('are the ones who may act in this company, whatever they may do in another', async () => {
    expect(await directory.userIdsWithPermission(two.companyA, 'workflow_engine:act')).toEqual([two.people['decide']]);
    expect(await directory.userIdsWithPermission(two.companyB, 'workflow_engine:act')).toEqual([two.people['ambas']]);
    expect(two.names(await directory.usersInRole(two.companyA, two.roles['decide-A']))).toEqual(['decide']);
  });

  it('offers the people of this company, saying who can answer a task and whether there are more', async () => {
    const page = await directory.people(two.companyA, { limit: 50 });
    expect(two.names(page.rows)).toEqual(['ambas', 'decide', 'reparte']);
    expect(page.rows.filter((person) => person.canAct).map((person) => person.id)).toEqual([two.people['decide']]);
    expect(page.more).toBe(false);

    const first = await directory.people(two.companyA, { limit: 2 });
    expect([first.rows.length, first.more]).toEqual([2, true]);
    // The ones a saved design names, all in one question; somebody suspended is no longer one of them.
    const named = await directory.people(two.companyA, { ids: [two.people['decide'], two.people['suspendida']], limit: 50 });
    expect([two.names(named.rows), named.more]).toEqual([['decide'], false]);
  });

  it('acts with what the person holds here, platform roles included, as their session would', async () => {
    expect(await directory.principal(two.companyA, two.people['ambas'])).toMatchObject({
      roleIds: [two.roles['vendedor-A']],
      permissions: ['invoices:view'],
    });
    expect((await directory.principal(two.companyA, two.people['decide']))?.permissions.sort()).toEqual(['support:read', 'workflow_engine:act']);
    expect(await directory.principal(two.companyA, two.people['suspendida'])).toBeNull();
  });

  it('knows which of the company\'s roles can answer a task, and how many people hold each', async () => {
    const roles = await directory.roles(two.companyA);
    const able = roles.filter((role) => roleHolds(role, 'workflow_engine:act'));
    expect(able.map(({ id, members }) => ({ id, members }))).toEqual([{ id: two.roles['decide-A'], members: 1 }]);
    expect(roles.some((role) => role.id === two.roles['admin-B'])).toBe(false);
  });
});
