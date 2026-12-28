import type { Permission } from '@virtex/shared/types';
import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { hasPermission } from '@virtex/shared/util-auth';
import { AuthenticatedUser } from '../../security/principal';
import { ForbiddenError } from '../../i18n/localized.exception';
import { PrincipalResolverPort } from './ports/active-tenant.ports';
import { TenantDirectoryPort } from './ports/tenant-directory.port';
import { currentTenantStore } from './tenant-context';
import { runAsTenantJob } from './tenant-job';
import { isMembershipDenial } from './membership-denial';

/** A company of a group, as a refusal names it. */
export interface GroupMemberRef {
  readonly organizationId: string;
  readonly legalName: string;
}

/**
 * Work that spans the companies of a group — consolidating them, posting from one to another —
 * under row-level policies that isolate every company from every other (ADR-0005; finding PLAT-02).
 *
 * ## What was wrong
 *
 * A request runs in ONE company's row-level context: the one the person is acting in. The group
 * operations read the other companies from inside it — consolidation asked for each subsidiary's
 * balance sheet, settings, accounts, invoices and bills while bound to the parent — and no policy
 * lets one company read another's rows. Connected as the database owner, which the tests and the
 * development database are, the policies do not apply and everything worked. Connected as
 * `virtex_app`, as production is, the parent saw its subsidiaries as empty: consolidation refused
 * with «no ledger», an elimination found no intragroup sale, a mapping could not find the
 * subsidiary's accounts. A paid capability that only ever worked where the isolation was off.
 *
 * Widening a policy — «a parent may read its subsidiaries» — would have made it work and broken
 * the rule that matters more: belonging to a company is what lets you see its books, and a group
 * structure is not a membership.
 *
 * ## The rule
 *
 * 1. **Stay within one tenant** (docs/arquitectura/02 §4): every member must live in the tenant of
 *    the company the person is acting in, which is to say under the same customer. A group's
 *    companies are placed together, so this refuses nothing a group can legitimately do; it is what
 *    keeps a structure stored in `organization_subsidiaries` from ever reaching across customers.
 * 2. **Authorize each member** for the person, with the permission the operation needs THERE: the
 *    principal is resolved for that company exactly as switching to it would resolve it, so a
 *    person who could not open a subsidiary's balance sheet cannot have consolidation read it for
 *    them either.
 * 3. **Read each member in its own context**: `read`, on a connection of its own; inside the
 *    caller's transaction, `actAsTenantWithin` (`tenant-job.ts`), which switches the transaction to
 *    the member for the work and gives it back. The policies stay exactly as they are.
 */
@Injectable()
export class GroupScope {
  constructor(
    private readonly dataSource: DataSource,
    private readonly identity: PrincipalResolverPort,
    private readonly directory: TenantDirectoryPort,
  ) {}

  /**
   * Refuses unless every member lives in the tenant of `home`, the company the operation runs for.
   *
   * Every group operation passes through it, with a person or without one — a scheduled run has no
   * actor to authorize, and still must not reach across customers. `authorize` applies it first.
   */
  async confine(home: string, members: readonly GroupMemberRef[]): Promise<void> {
    const tenants = await this.directory.tenantsOf([home, ...members.map((m) => m.organizationId)]);
    const tenant = tenants.get(home);
    for (const member of members) {
      if (!tenant || tenants.get(member.organizationId) !== tenant) {
        throw new ForbiddenError('auth.group_member_other_tenant', { member: member.legalName });
      }
    }
  }

  /**
   * Refuses unless every member lives in the tenant of the company `actor` is acting in (`confine`),
   * and `actor` may act in every member with all of `permissions`. The member the actor is acting
   * in is judged by the principal already resolved for this request.
   */
  async authorize(actor: AuthenticatedUser, members: readonly GroupMemberRef[], permissions: readonly Permission[]): Promise<void> {
    await this.confine(actor.organizationId, members);
    for (const member of members) {
      let principal: AuthenticatedUser;
      if (member.organizationId === actor.organizationId) {
        principal = actor;
      } else {
        try {
          principal = await this.identity.resolveForOrganization(actor, member.organizationId);
        } catch (error) {
          if (isMembershipDenial(error)) {
            throw new ForbiddenError('auth.group_member_not_accessible', { member: member.legalName });
          }
          throw error;
        }
      }
      if (!hasPermission(principal.permissions, permissions)) {
        throw new ForbiddenError('auth.group_member_not_permitted', { member: member.legalName });
      }
    }
  }

  /**
   * `work` as `organizationId`, on a connection bound to it — or directly, when the unit of work
   * already acts as that company. For reads that are not part of the caller's transaction.
   */
  read<T>(organizationId: string, work: () => Promise<T>): Promise<T> {
    if (currentTenantStore()?.organizationId === organizationId) return work();
    return runAsTenantJob(this.dataSource, organizationId, work);
  }
}
