import { UnauthorizedException } from '@nestjs/common';
import type { AuthenticatedUser } from '../../security/principal';
import { GroupScope } from './group-scope';
import { fakeTenantDataSource } from './testing';
import { currentTenantStore, runInTenantContext } from './tenant-context';

/**
 * The group scope (PLAT-02): a member of a group is read for a person who may read it there, in that
 * member's own row-level context — never by widening a policy.
 */
describe('GroupScope', () => {
  const PARENT = '11111111-1111-4111-8111-111111111111';
  const SUBSIDIARY = '22222222-2222-4222-8222-222222222222';
  const actor = { id: 'u1', organizationId: PARENT, permissions: ['financials:consolidate'] } as unknown as AuthenticatedUser;
  const member = { organizationId: SUBSIDIARY, legalName: 'QA Filial' };

  function scope(resolve: (organizationId: string) => Promise<Partial<AuthenticatedUser>>) {
    const dataSource = fakeTenantDataSource();
    const identity = { resolveForOrganization: jest.fn((_actor: AuthenticatedUser, organizationId: string) => resolve(organizationId)) };
    return { groupScope: new GroupScope(dataSource as never, identity as never), identity, dataSource };
  }

  describe('authorize', () => {
    it('judges the company the person acts in by the principal already resolved, without resolving it again', async () => {
      const { groupScope, identity } = scope(async () => ({}));
      await expect(groupScope.authorize(actor, [{ organizationId: PARENT, legalName: 'QA Matriz' }], ['financials:consolidate'])).resolves.toBeUndefined();
      expect(identity.resolveForOrganization).not.toHaveBeenCalled();
    });

    it('resolves the person in every other member and lets them through with the permission there', async () => {
      const { groupScope, identity } = scope(async (organizationId) => ({ organizationId, permissions: ['reports:*'] }));
      await expect(groupScope.authorize(actor, [member], ['reports:view_financial'])).resolves.toBeUndefined();
      expect(identity.resolveForOrganization).toHaveBeenCalledWith(actor, SUBSIDIARY);
    });

    it('refuses a member the person does not belong to, naming it', async () => {
      const { groupScope } = scope(async () => {
        throw new UnauthorizedException({ code: 'AUTH_INVALID_CREDENTIALS' });
      });
      await expect(groupScope.authorize(actor, [member], ['reports:view_financial'])).rejects.toMatchObject({
        messageKey: 'auth.group_member_not_accessible',
        params: { member: 'QA Filial' },
      });
    });

    it('refuses a member where the person lacks the permission, naming it', async () => {
      const { groupScope } = scope(async (organizationId) => ({ organizationId, permissions: ['invoices:view'] }));
      await expect(groupScope.authorize(actor, [member], ['reports:view_financial'])).rejects.toMatchObject({
        messageKey: 'auth.group_member_not_permitted',
        params: { member: 'QA Filial' },
      });
    });

    it('lets any other failure of the resolution keep its own answer', async () => {
      const locked = new UnauthorizedException({ code: 'AUTH_ACCOUNT_LOCKED' });
      const { groupScope } = scope(async () => {
        throw locked;
      });
      await expect(groupScope.authorize(actor, [member], ['reports:view_financial'])).rejects.toBe(locked);
    });

    it('holds the permission to what the person has there: a tenant wildcard is not a platform right', async () => {
      const { groupScope } = scope(async (organizationId) => ({ organizationId, permissions: ['*'] }));
      await expect(groupScope.authorize(actor, [member], ['platform:extensions_publish'])).rejects.toMatchObject({
        messageKey: 'auth.group_member_not_permitted',
      });
    });
  });

  describe('read', () => {
    it('reads another member on a connection bound to that member', async () => {
      const { groupScope, dataSource } = scope(async () => ({}));
      const seen = await groupScope.read(SUBSIDIARY, async () => currentTenantStore()?.organizationId);
      expect(seen).toBe(SUBSIDIARY);
      expect(dataSource.tenantQueries).toEqual([
        "SELECT set_config('app.current_organization', $1, false)",
        'RESET app.current_organization',
      ]);
    });

    it('reads the member the unit of work already acts as in place, without a second connection', async () => {
      const { groupScope, dataSource } = scope(async () => ({}));
      const seen = await runInTenantContext({ organizationId: PARENT, manager: {} as never }, () =>
        groupScope.read(PARENT, async () => currentTenantStore()?.organizationId),
      );
      expect(seen).toBe(PARENT);
      expect(dataSource.tenantQueries).toEqual([]);
    });
  });
});
