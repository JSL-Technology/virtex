import { IsOrganizationOwnerPolicy } from './is-organization-owner.policy';

/**
 * Who may act on a self-scoped organization route (PATCH /organizations/profile and the like).
 *
 * The decision is "holds `settings:edit_company`", and holding is the shared matcher's question:
 * the policy used to compare the exact string and the global wildcard only, so a role granted
 * `settings:*` passed the guard and was then refused here.
 */
describe('IsOrganizationOwnerPolicy on a self-scoped route', () => {
  const policy = new IsOrganizationOwnerPolicy({} as never, {} as never, {} as never);
  const request = { params: {} } as never;
  const member = (permissions: string[]) => ({ id: 'u-1', organizationId: 'org-1', roles: [{ name: 'Contador' }], permissions });

  it.each([
    ['the exact permission', ['settings:edit_company']],
    ['the settings wildcard', ['settings:*']],
    ['the tenant wildcard', ['*']],
  ])('lets a member holding %s through', async (_how, permissions) => {
    await expect(policy.can(member(permissions), request)).resolves.toBe(true);
  });

  it.each([
    ['nothing', []],
    ['a wildcard over another module', ['sales:*']],
    ['a neighbouring settings right', ['settings:view']],
  ])('refuses a member holding %s', async (_how, permissions) => {
    await expect(policy.can(member(permissions), request)).resolves.toBe(false);
  });
});
