import { Injectable } from '@nestjs/common';
import { EntityManager, IsNull, Repository } from 'typeorm';
import { UserOrganization } from '../entities/user-organization.entity';
import { Organization } from '../entities/organization.entity';
import { UserCacheService } from '../../auth/modules/user-cache.service';
import { AfterCommit } from '../../contracts/transactions/after-commit.contract';
import { InjectTenantRepository } from '../../shared/tenancy/tenant-unit-of-work';
import { actAsTenantWithin } from '../../shared/tenancy/tenant-job';
import { NotFoundError } from '../../i18n/localized.exception';

/** One tenant a person can act in, as the UI and the token both need it. */
export interface MembershipSummary {
  id: string;
  legalName: string;
  /** El identificador de la empresa en la URL; el cliente construye los enlaces con él. */
  slug: string;
  isActive: boolean;
}

/**
 * Who belongs to which tenant.
 *
 * `user_organizations` was created by migration, backfilled, and indexed twice — and then written
 * by nothing at all. One raw SQL query read it during authentication; no code path ever inserted a
 * row. So every membership in the system was whatever the backfill happened to capture on the day
 * it ran, and the multi-tenancy the table exists for could not actually happen: registering an
 * owner did not create a membership, and inviting a colleague did not either.
 *
 * This service is the only place the application writes memberships, so "which tenants may this
 * person act in" has exactly one answer and one implementation. The database writes one more: the
 * membership of a person's home company, whenever the person is created or their home changes
 * (`users_join_home`, `UserRowSecurity1790201900000`), so that no path can leave a person without
 * the company they belong to.
 */
@Injectable()
export class MembershipService {
  constructor(
    @InjectTenantRepository(UserOrganization)
    private readonly membershipRepository: Repository<UserOrganization>,
    @InjectTenantRepository(Organization)
    private readonly organizationRepository: Repository<Organization>,
    private readonly userCacheService: UserCacheService,
    private readonly afterCommit: AfterCommit,
  ) {}

  /**
   * Record that a user may act in an organization. Idempotent.
   *
   * Takes an optional `EntityManager` so it participates in the transaction that created the user
   * — a membership written outside that transaction would survive a rollback and grant access to
   * a tenant whose owner was never created.
   *
   * ## The grant takes effect when it commits, not when the cache expires
   *
   * `resolveOrganizationContext` validates the company against the person's CACHED memberships,
   * which live fifteen minutes. `revoke` cleared that cache; `grant` did not, so a membership just
   * granted did not work until the entry expired: the owner who created a subsidiary was refused
   * with «organization not accessible» when switching to it, and so was someone who had just
   * accepted an invitation to a second company (finding PLAT-03). The cache is cleared once the
   * transaction that granted it commits — cleared before, a request in between would load the old
   * memberships from the database and cache them again.
   */
  async grant(userId: string, organizationId: string, manager?: EntityManager): Promise<void> {
    const repo = manager ? manager.getRepository(UserOrganization) : this.membershipRepository;

    await repo
      .createQueryBuilder()
      .insert()
      .into(UserOrganization)
      .values({ userId, organizationId })
      .orIgnore()
      .execute();

    await this.afterCommit.runAfterCommit(repo.manager, `membership-granted:${userId}:${organizationId}`, () =>
      this.userCacheService.clearUserSession(userId),
    );
  }

  /**
   * Remove a person from ONE company, and say whether they still belong to another.
   *
   * The caller decides from the answer whether the identity itself goes (`gone`) or stays
   * (`stays`). That used to be a count of the person's memberships, which under the row-level
   * policies (AUDIT-008) sees only the removing company's: it would count zero and delete someone
   * who still works elsewhere. `membership_leave` answers inside the database, for the company
   * acting only, and moves the person's home company off the one they left — without telling the
   * caller which companies remain (`MembershipRowSecurity1790200600000`).
   *
   * Runs in the caller's transaction, as `organizationId`. The cached principal is dropped once it
   * commits, so the removal applies to the very next request rather than at cache expiry.
   */
  async leave(userId: string, organizationId: string, manager: EntityManager): Promise<'stays' | 'gone'> {
    const [{ outcome }]: Array<{ outcome: 'stays' | 'gone' | 'not_member' }> = await actAsTenantWithin(
      manager,
      organizationId,
      () => manager.query(`SELECT public.membership_leave($1) AS outcome`, [userId]),
    );
    if (outcome === 'not_member') {
      // Removed concurrently, between finding the member and removing them.
      throw new NotFoundError('users.user_id_not_found_in_your_organization', { id: userId });
    }
    await this.afterCommit.runAfterCommit(manager, `membership-left:${userId}:${organizationId}`, () =>
      this.userCacheService.clearUserSession(userId),
    );
    return outcome;
  }

  /**
   * Whether the person may act in the tenant: a membership exists AND the tenant has not suspended
   * it. A suspended membership is a membership in the administration screen and nowhere else.
   */
  async isMember(userId: string, organizationId: string): Promise<boolean> {
    return (
      (await this.membershipRepository.countBy({ userId, organizationId, suspendedAt: IsNull() })) > 0
    );
  }

  /** Whether a membership row exists at all, suspended or not. */
  async hasMembershipRow(userId: string, organizationId: string): Promise<boolean> {
    return (await this.membershipRepository.countBy({ userId, organizationId })) > 0;
  }

  /**
   * Stop a person acting in ONE tenant, without touching their account.
   *
   * The tenant-local counterpart of blocking. A tenant that is not the person's home organization
   * has no authority over the identity — blocking the account would cut them off from every other
   * tenant too — but it has full authority over access to itself, and this is that authority.
   * The cached principal is dropped so the suspension applies to the very next request.
   */
  async suspend(userId: string, organizationId: string, manager?: EntityManager): Promise<void> {
    const repo = manager ? manager.getRepository(UserOrganization) : this.membershipRepository;
    await repo.update({ userId, organizationId }, { suspendedAt: new Date() });
    await this.userCacheService.clearUserSession(userId);
  }

  /** Lift a tenant-local suspension. */
  async reinstate(userId: string, organizationId: string, manager?: EntityManager): Promise<void> {
    const repo = manager ? manager.getRepository(UserOrganization) : this.membershipRepository;
    await repo.update({ userId, organizationId }, { suspendedAt: null });
    await this.userCacheService.clearUserSession(userId);
  }

  /** Whether this tenant has suspended the person. False when there is no membership at all. */
  async isSuspended(userId: string, organizationId: string): Promise<boolean> {
    const row = await this.membershipRepository.findOne({
      where: { userId, organizationId },
      select: ['userId', 'suspendedAt'],
    });
    return Boolean(row?.suspendedAt);
  }

  /**
   * Every tenant a person may act in, with the one they are currently in marked.
   *
   * Only what the memberships say. The home company is one of them by construction: the database
   * writes the membership of a person's home when the person is created or their home changes
   * (`users_join_home`, `UserRowSecurity1790201900000`), whichever path or version writes the row.
   * This used to write a missing one here, during the sign-in — a write on the authentication path
   * that called itself a «remiendo», and the only place enterprise SSO's people ever got theirs.
   */
  async listFor(userId: string, activeOrganizationId?: string | null): Promise<MembershipSummary[]> {
    const rows = await this.organizationRepository
      .createQueryBuilder('o')
      .innerJoin(UserOrganization, 'uo', 'uo.organization_id = o.id')
      .where('uo.user_id = :userId', { userId })
      // A suspended membership grants nothing. This list is what `resolveOrganizationContext`
      // authorises a tenant switch against, so leaving it out here is what enforces it.
      .andWhere('uo.suspended_at IS NULL')
      .select(['o.id AS id', 'o.legal_name AS "legalName"', 'o.slug AS slug'])
      .orderBy('o.legal_name', 'ASC')
      .getRawMany<{ id: string; legalName: string; slug: string }>();

    return rows.map((row) => ({
      ...row,
      isActive: row.id === activeOrganizationId,
    }));
  }
}
