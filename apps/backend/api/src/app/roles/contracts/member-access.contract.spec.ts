import { DataSource } from 'typeorm';
import { describeWithDb, openTestDataSource } from '../../common/database/testing/integration-db';
import { TwoCompanies } from './testing/two-companies.fixture';
import {
  companyAdministrators,
  loadCompanyRoles,
  loadMemberAccess,
  loadMembers,
  loadMembersAccess,
  membersWithPermission,
  membersWithRole,
} from './member-access.contract';

/**
 * Who works in a company and what they may do in it, with people who work for two (FU-31).
 *
 * `roles` and `user_roles` have no row-level security, so nothing but these queries keeps what a
 * person may do in one company from counting in the other.
 */
describeWithDb('who is in a company, and what they hold there', () => {
  let ds: DataSource;
  let two: TwoCompanies;
  let companyA: string;
  let companyB: string;
  let people: Record<string, string>;
  let roles: Record<string, string>;
  const names = (members: ReadonlyArray<{ id: string }>) => two.names(members);

  beforeAll(async () => {
    ds = await openTestDataSource();
    two = await new TwoCompanies(ds).create();
    ({ companyA, companyB, people, roles } = two);
  });

  afterAll(async () => {
    if (!ds?.isInitialized) return;
    await two?.remove();
    await ds.destroy();
  });

  it('counts the people with a live account and a live membership', async () => {
    expect(names(await loadMembers(ds, companyA))).toEqual(['ambas', 'decide', 'reparte']);
    expect(names(await loadMembers(ds, companyA, { except: people['ambas'], ids: [people['ambas'], people['decide']] }))).toEqual(['decide']);
    expect(await loadMembers(ds, companyA, { ids: [] })).toEqual([]);
  });

  it('finds them by name or e-mail, and takes a wildcard as the character it is', async () => {
    expect(names(await loadMembers(ds, companyA, { search: 'REPARTE q' }))).toEqual(['reparte']);
    expect(names(await loadMembers(ds, companyA, { search: `qa-decide-${people['decide']}` }))).toEqual(['decide']);
    expect(await loadMembers(ds, companyA, { search: '%' })).toEqual([]);
  });

  it('does not take what somebody may do in another company for what they may do here', async () => {
    expect(names(await membersWithPermission(ds, companyA, 'workflow_engine:act'))).toEqual(['decide']);
    expect(names(await membersWithPermission(ds, companyB, 'workflow_engine:act'))).toEqual(['ambas']);
    expect((await loadMemberAccess(ds, companyA, people['ambas'])).permissions).toEqual(['invoices:view']);
    expect((await loadMembersAccess(ds, companyA)).find((access) => access.userId === people['ambas'])?.permissions).toEqual(['invoices:view']);
    expect(names(await membersWithRole(ds, companyA, roles['admin-B']))).toEqual([]);
  });

  it('knows an administrator by what they hold, not by the name of a role', async () => {
    expect(names(await companyAdministrators(ds, companyA))).toEqual(['reparte']);
    expect(names(await companyAdministrators(ds, companyB))).toEqual(['ambas']);
    expect(await companyAdministrators(ds, companyA, people['reparte'])).toEqual([]);
  });

  it('lists the roles of the company itself, with the people who hold them today', async () => {
    const own = await loadCompanyRoles(ds, companyA);
    expect(own.map(({ id, members }) => ({ id, members })).sort((a, b) => a.id.localeCompare(b.id))).toEqual(
      [
        { id: roles['vendedor-A'], members: 1 },
        { id: roles['decide-A'], members: 1 },
        { id: roles['personas-A'], members: 1 },
        { id: roles['roles-A'], members: 1 },
      ].sort((a, b) => a.id.localeCompare(b.id)),
    );
  });

  it('leaves nobody else in a company whose other members are suspended', async () => {
    expect(await loadMembers(ds, companyB, { except: people['ambas'] })).toEqual([]);
  });
});
