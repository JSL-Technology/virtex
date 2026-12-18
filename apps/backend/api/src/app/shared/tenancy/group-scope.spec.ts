import { UnauthorizedException } from '@nestjs/common';
import { READ_BACK_UNIT_OF_WORK_SQL, RESET_UNIT_OF_WORK_SQL, STAMP_TENANT_SQL } from './tenant-connection';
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

  const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  /** Every company in one tenant unless `tenantOf` says otherwise; one it returns null for does not exist. */
  function scope(
    resolve: (organizationId: string) => Promise<Partial<AuthenticatedUser>>,
    tenantOf: (organizationId: string) => string | null = () => TENANT,
  ) {
    const dataSource = fakeTenantDataSource();
    const identity = { resolveForOrganization: jest.fn((_actor: AuthenticatedUser, organizationId: string) => resolve(organizationId)) };
    const directory = {
      tenantsOf: jest.fn(async (ids: readonly string[]) => {
        const placed = ids.map((id) => [id, tenantOf(id)] as const).filter((entry): entry is readonly [string, string] => entry[1] !== null);
        return new Map(placed);
      }),
    };
    return { groupScope: new GroupScope(dataSource as never, identity as never, directory as never), identity, directory, dataSource };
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

    it('refuses a member that lives in another tenant, naming it, before asking about the person there', async () => {
      const { groupScope, identity } = scope(
        async (organizationId) => ({ organizationId, permissions: ['reports:*'] }),
        (organizationId) => (organizationId === SUBSIDIARY ? 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' : TENANT),
      );
      await expect(groupScope.authorize(actor, [member], ['reports:view_financial'])).rejects.toMatchObject({
        messageKey: 'auth.group_member_other_tenant',
        params: { member: 'QA Filial' },
      });
      // Even holding every permission there: a structure that reaches across customers is refused
      // whoever asks, so the person's rights in the other company are not even looked up.
      expect(identity.resolveForOrganization).not.toHaveBeenCalled();
    });

    it('refuses a member the directory does not know, as living in no tenant of the group', async () => {
      const { groupScope } = scope(
        async (organizationId) => ({ organizationId, permissions: ['reports:*'] }),
        (organizationId) => (organizationId === SUBSIDIARY ? null : TENANT),
      );
      await expect(groupScope.authorize(actor, [member], ['reports:view_financial'])).rejects.toMatchObject({
        messageKey: 'auth.group_member_other_tenant',
      });
    });

    it('asks the directory once, for the company acted in and every member together', async () => {
      const { groupScope, directory } = scope(async (organizationId) => ({ organizationId, permissions: ['reports:*'] }));
      const other = { organizationId: '33333333-3333-4333-8333-333333333333', legalName: 'QA Filial 2' };
      await groupScope.authorize(actor, [member, other], ['reports:view_financial']);
      expect(directory.tenantsOf).toHaveBeenCalledTimes(1);
      expect(directory.tenantsOf).toHaveBeenCalledWith([PARENT, SUBSIDIARY, other.organizationId]);
    });

    it('confines a run with no person to the tenant too: nothing about the person is asked', async () => {
      const { groupScope, identity } = scope(
        async () => ({}),
        (organizationId) => (organizationId === SUBSIDIARY ? 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' : TENANT),
      );
      await expect(groupScope.confine(PARENT, [member])).rejects.toMatchObject({
        messageKey: 'auth.group_member_other_tenant',
        params: { member: 'QA Filial' },
      });
      await expect(groupScope.confine(PARENT, [{ organizationId: PARENT, legalName: 'QA Matriz' }])).resolves.toBeUndefined();
      expect(identity.resolveForOrganization).not.toHaveBeenCalled();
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
        STAMP_TENANT_SQL,
        RESET_UNIT_OF_WORK_SQL,
        // The reset is verified before the connection goes back to the pool (AUDIT-007).
        READ_BACK_UNIT_OF_WORK_SQL,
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
