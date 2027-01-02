import { normaliseRegionalFormat } from '@virtex/shared/types';

import { Injectable, Inject, forwardRef, Logger, UnauthorizedException } from '@nestjs/common';
import { AuthError } from '../auth/enums/auth-error.enum';
import { UserProfilePort } from './ports/user-profile.port';
import { SessionInvalidatorPort } from '../auth/ports/session-invalidator.port';
import { PasswordVerifierPort } from '../auth/ports/password-verifier.port';
import { Repository } from 'typeorm';
import { User } from './entities/user.entity/user.entity';
import { UserStatus } from './entities/user.entity/user.entity';
import { Organization } from '../organizations/entities/organization.entity';
import { InviteUserDto } from './entities/user.entity/invite-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { RequestEmailChangeDto, ConfirmEmailChangeDto } from './dto/email-change.dto';
import { MailService } from '../mail/mail.service';
import { RolesService } from '../roles/roles.service';
import { Role } from '../roles/entities/role.entity';
import * as crypto from 'crypto';
import { UserCacheService } from '../auth/modules/user-cache.service';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { SaasService } from '../saas/saas.service';
import { SaasResource } from '../saas/enums/saas-resource.enum';
import { MembershipService } from '../organizations/services/membership.service';
import { UserOrganization } from '../organizations/entities/user-organization.entity';
import { AuthenticatedUser } from '../security/principal';
import { hasPermission } from '@virtex/shared/util-auth';
import { AuditTrailService } from '../audit/audit.service';
import { saveIdentity, replaceRolesInOrganization } from './persistence/identity-writes';
import { CredentialStore, type SignInCandidate, type SignInCredential } from './persistence/credential-store';
import { PeopleDirectory, type AddressedPerson } from './persistence/people-directory';
import { OrganizationInvitationsService } from './invitations/organization-invitations.service';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError, UnauthorizedError } from '../i18n/localized.exception';
import { LocalizedMessage } from '../i18n/localized-message';
import { InjectTenantRepository, TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';

/** One row of a user's activity, as the administration screen renders it. */
export interface UserActivityEntry {
  id: string;
  action: string;
  entity: string;
  entityId: string | null;
  at: Date;
  ipAddress: string | null;
  details: Record<string, unknown> | null;
}

/** How long an invitation can be accepted: an instant seven days on, whatever the calendar. */
const INVITATION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class UsersService extends UserProfilePort {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    @InjectTenantRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectTenantRepository(Organization)
    private readonly orgRepository: Repository<Organization>,
    private readonly rolesService: RolesService,
    private readonly mailService: MailService,
    private readonly userCacheService: UserCacheService,
    private readonly passwordService: PasswordVerifierPort,
    private readonly eventEmitter: EventEmitter2,
    private readonly saasService: SaasService,
    private readonly db: TenantUnitOfWork,
    private readonly sessionService: SessionInvalidatorPort,
    private readonly membershipService: MembershipService,
    private readonly auditTrailService: AuditTrailService,
    private readonly invitations: OrganizationInvitationsService,
    // What a company may do to a member's credentials, and the sign-in's look-up of them
    // (`UserSecurityRowSecurity1790201800000`).
    private readonly credentials: CredentialStore,
    // Who an address names, outside the people a company has and the person's own row
    // (`UserRowSecurity1790201900000`).
    private readonly people: PeopleDirectory,
  ) { super(); }

  /**
   * Fields a user may change about themselves through the profile screen.
   *
   * This is an explicit allow-list rather than `Object.assign(user, dto)`. The previous version
   * copied whatever the DTO carried and relied entirely on the global ValidationPipe
   * (`whitelist: true`) to strip anything dangerous — a single point of failure sitting outside
   * this service. Any caller that reached it without the pipe (an internal call, a controller
   * registered without the global pipe, a future refactor) could rewrite `email`, `status`,
   * `organizationId` or `roles` through what looks like a harmless profile update.
   *
   * Email is deliberately absent: changing it is a two-step, token-confirmed operation
   * (requestEmailChange + confirmEmailChange), because a silent change would let a hijacked
   * session redirect account recovery and lock out the real owner.
   */
  private static readonly SELF_EDITABLE_PROFILE_FIELDS = [
    'firstName',
    'lastName',
    'phone',
    'jobTitle',
    'preferredLanguage',
  ] as const;

  async updateProfile(
    id: string,
    updateProfileDto: UpdateProfileDto,
    organizationId: string,
  ): Promise<User> {
    // Tenant-scoped so the response carries the roles for THIS tenant, matching what the profile
    // screen renders and what `GET /users/profile` returns.
    const user = await this.findOne(id, organizationId);

    // A new phone number is unverified until proven, otherwise SMS-based recovery could be
    // pointed at an attacker-controlled number without any challenge.
    if (updateProfileDto.phone !== undefined && updateProfileDto.phone !== user.phone) {
      user.isPhoneVerified = false;
    }

    for (const field of UsersService.SELF_EDITABLE_PROFILE_FIELDS) {
      const value = (updateProfileDto as Record<string, unknown>)[field];
      if (value !== undefined) {
        (user as unknown as Record<string, unknown>)[field] = value;
      }
    }
    // Stored cleaned: only the known fields with known values, and no row at all for «automatic».
    if (updateProfileDto.regionalFormat !== undefined) {
      const format = normaliseRegionalFormat(updateProfileDto.regionalFormat);
      user.regionalFormat = Object.keys(format).length > 0 ? format : null;
    }

    await this.userCacheService.clearUserSession(id);
    // `findOne` loaded the roles filtered to this tenant; a plain `save` would have synchronised
    // that filtered list and deleted the person's roles everywhere else. See `identity-writes.ts`.
    return saveIdentity(this.userRepository.manager, user);
  }

  /**
   * Clear the user's avatar, returning them to the default.
   *
   * The column is nulled explicitly (not via `updateProfile`, whose DTO validates `avatarUrl` as an
   * https URL and so cannot carry an empty value). Setting `null` — rather than `undefined`, which
   * TypeORM ignores on save — is what persists the removal. The stored file is left in place, as the
   * upload path already does when it replaces an avatar; no row references it any longer.
   */
  async removeAvatar(id: string, organizationId: string): Promise<User> {
    const user = await this.findOne(id, organizationId);
    (user as { avatarUrl: string | null }).avatarUrl = null;
    await this.userCacheService.clearUserSession(id);
    return saveIdentity(this.userRepository.manager, user);
  }

  /**
   * Make `storageKey` the person's photo, and say which object it replaces, so the caller can
   * delete that one once this has committed.
   *
   * One column, written with an UPDATE rather than through `saveIdentity`: nothing else of the
   * identity changes. The row is locked while it is read and written, so of two uploads racing,
   * the second sees the first's key as the one it replaces — no photo is orphaned and none that is
   * current is deleted.
   *
   * It throws only when nothing was written: the caller deletes the uploaded object on a failure,
   * so a failure after the commit would delete the photo the row now names.
   */
  async replaceAvatar(id: string, storageKey: string): Promise<{ previousKey: string | null }> {
    const previousKey = await this.userRepository.manager.transaction(async (manager) => {
      const rows: Array<{ key: string | null }> = await manager.query(
        `SELECT "avatar_storage_key" AS "key" FROM "users" WHERE "id" = $1 FOR UPDATE`,
        [id],
      );
      if (rows.length === 0) throw new NotFoundError('users.user_id_not_found', { id });
      await manager.update(User, { id }, { avatarStorageKey: storageKey });
      return rows[0].key;
    });
    // The cached session carries the person, photo included. Dropping it is not part of the change:
    // the photo is saved, and a cache that cannot be reached shows the previous one until it expires.
    try {
      await this.userCacheService.clearUserSession(id);
    } catch (error) {
      this.logger.error(`The cached session of user ${id} keeps the previous photo: ${(error as Error).message}`, (error as Error).stack);
    }
    return { previousKey: previousKey && previousKey !== storageKey ? previousKey : null };
  }

  // NOTE: the secure two-step email-change flow (requestEmailChange + confirmEmailChange)
  // is defined further below. The previous single-step variant was removed in favour of it.

  async findAllByOrg(
    organizationId: string,
    options: {
      page: number;
      pageSize: number;
      searchTerm?: string;
      statusFilter?: string;
      sortColumn?: string;
      sortDirection?: 'ASC' | 'DESC';
    },
  ): Promise<{ data: User[]; total: number }> {
    const {
      page,
      pageSize,
      searchTerm,
      statusFilter,
      sortColumn,
      sortDirection,
    } = options;

    // Membership, not the single `users.organization_id` column.
    //
    // Every administration query in this service filtered by that column, while authentication
    // resolved access from `user_organizations`. The two disagreed for exactly the case the
    // multi-tenancy exists to serve: an accountant invited by a second customer keeps their
    // original `organization_id`, so for that second tenant they were invisible — absent from the
    // user list, un-editable, un-blockable — while holding a live role there and working in the
    // data. The service's own comment calls that "the normal case, not an edge one".
    //
    // Roles are additionally filtered to the tenant being administered, so a user's role in
    // ANOTHER organization is never displayed or acted on here.
    const queryBuilder = this.userRepository.createQueryBuilder('user');

    queryBuilder
      .innerJoin(
        UserOrganization,
        'membership',
        'membership.user_id = user.id AND membership.organization_id = :organizationId',
        { organizationId },
      )
      .leftJoinAndSelect(
        'user.roles',
        'role',
        'role.organizationId = :organizationId OR role.organizationId IS NULL',
        { organizationId },
      )
      .skip((page - 1) * pageSize)
      .take(pageSize);

    if (searchTerm) {
      queryBuilder.andWhere(
        '(user.firstName ILIKE :searchTerm OR user.lastName ILIKE :searchTerm OR user.email ILIKE :searchTerm)',
        { searchTerm: `%${searchTerm}%` },
      );
    }

    // What THIS tenant sees as the status is the account's status combined with the membership's:
    // a person the tenant suspended is blocked here, whatever their account says elsewhere.
    if (statusFilter && statusFilter !== 'all') {
      if (statusFilter === UserStatus.BLOCKED) {
        queryBuilder.andWhere('(user.status = :status OR membership.suspended_at IS NOT NULL)', {
          status: statusFilter,
        });
      } else {
        queryBuilder.andWhere('user.status = :status AND membership.suspended_at IS NULL', {
          status: statusFilter,
        });
      }
    }

    if (sortColumn && sortDirection) {
      const allowedColumns = [
        'firstName',
        'lastName',
        'email',
        'status',
        'createdAt',
      ];
      if (allowedColumns.includes(sortColumn)) {
        queryBuilder.orderBy(`user.${sortColumn}`, sortDirection);
      }
    } else {
      queryBuilder.orderBy('user.createdAt', 'DESC');
    }

    const [data, total] = await queryBuilder.getManyAndCount();
    await this.applyMembershipStatus(data, organizationId);

    return { data, total };
  }

  /**
   * Show a tenant-suspended member as BLOCKED to that tenant.
   *
   * The status column belongs to the ACCOUNT, and a tenant that is not the person's home cannot
   * change it; what it can change is its own membership. The administration screen reads one
   * status, so the two are folded together here, for this tenant only, in memory.
   */
  private async applyMembershipStatus(users: User[], organizationId: string): Promise<void> {
    if (!users.length) return;
    const suspended: Array<{ user_id: string }> = await this.userRepository.manager.query(
      `SELECT user_id FROM user_organizations
        WHERE organization_id = $1 AND suspended_at IS NOT NULL AND user_id = ANY($2::uuid[])`,
      [organizationId, users.map((user) => user.id)],
    );
    const ids = new Set(suspended.map((row) => row.user_id));
    for (const user of users) {
      if (ids.has(user.id)) user.status = UserStatus.BLOCKED;
    }
  }

  async updateUser(
    id: string,
    updateUserDto: UpdateUserDto,
    organizationId: string,
    actor: AuthenticatedUser,
  ): Promise<User> {
    const user = await this.findMemberToAdminister(id, organizationId);
    this.assertActorOutranks(actor, user);

    const { roleId, firstName, lastName } = updateUserDto;

    // The name belongs to the IDENTITY, which every tenant the person works for shares. Only the
    // home organization may rewrite it; any other tenant manages the role it granted, not the
    // person.
    if (firstName !== undefined || lastName !== undefined) {
      this.assertHomeOrganization(user, organizationId);
      if (firstName !== undefined) user.firstName = firstName;
      if (lastName !== undefined) user.lastName = lastName;
      await saveIdentity(this.userRepository.manager, user);
    }

    if (roleId) {
      const role = await this.rolesService.findOne(roleId, organizationId);
      if (!role) {
        throw new NotFoundError('users.role_role_id_not_found', { roleId });
      }
      // H-01 FIX: Validate the actor is actually allowed to grant this role. Without this,
      // a non-admin holding only `users:edit` could assign the ADMINISTRATOR role ('*') to
      // any user (including themselves) — a vertical privilege escalation.
      this.rolesService.assertCanAssignRole(actor, role);

      // Changing the role can strip administrative standing; make sure someone is left holding it.
      const wasAdministrator = UsersService.isAdministrator(user);
      const willBeAdministrator = UsersService.isAdministrator({ roles: [role] });
      if (wasAdministrator && !willBeAdministrator) {
        await this.assertOrganizationRetainsAdministrator(organizationId, id);
      }

      // Written through the join table and scoped to THIS tenant: the roles the person holds in
      // any other organization are neither read nor touched (see `identity-writes.ts`).
      await replaceRolesInOrganization(this.userRepository.manager, id, organizationId, [role.id]);
      user.roles = [
        ...(user.roles ?? []).filter((existing) => existing.organizationId !== organizationId),
        role,
      ];
    }

    // Permissions are resolved per request from the cached projection, so dropping it is what
    // makes the new role apply to the very next request. The token version is deliberately NOT
    // bumped: it is global, and bumping it here signed the person out of every OTHER tenant too.
    await this.userCacheService.clearUserSession(id);

    return user;
  }

  /**
   * Permissions that together constitute administrative control of an organization: the ability
   * to manage members and to rewrite the authorization graph.
   */
  private static readonly ADMIN_CAPABILITIES = ['users:edit', 'roles:edit'];

  private static isAdministrator(user: Pick<User, 'roles'>): boolean {
    const permissions = [...new Set((user.roles ?? []).flatMap((role) => role.permissions ?? []))];
    return UsersService.ADMIN_CAPABILITIES.every((capability) =>
      hasPermission(permissions, [capability]),
    );
  }

  /**
   * Refuse any change that would leave an organization with no administrator.
   *
   * Nothing prevented this before: the last administrator could be deleted, blocked, or demoted
   * to a role without `roles:edit`, at which point *no one* could create roles, invite members,
   * or restore access — the tenant is bricked and only a manual database edit recovers it.
   * Deleting your own account or blocking yourself achieved the same thing in one click.
   *
   * @param excludeUserId the user about to lose administrative standing
   */
  private async assertOrganizationRetainsAdministrator(
    organizationId: string,
    excludeUserId: string,
  ): Promise<void> {
    // Candidates are the tenant's MEMBERS, and only their roles IN this tenant count. Reading
    // `users.organization_id` missed every administrator who had joined by invitation from
    // another tenant, so the "last administrator" guard could refuse a legitimate change — or,
    // worse, let the real last administrator be demoted because someone else's role in a
    // different organization looked like administrative standing here.
    const candidates = await this.userRepository
      .createQueryBuilder('user')
      .innerJoin(
        UserOrganization,
        'membership',
        // A suspended member holds no standing here, so cannot be the administrator who is left.
        'membership.user_id = user.id AND membership.organization_id = :organizationId AND membership.suspended_at IS NULL',
        { organizationId },
      )
      .leftJoinAndSelect(
        'user.roles',
        'roles',
        'roles.organizationId = :organizationId OR roles.organizationId IS NULL',
        { organizationId },
      )
      .where('user.status = :status', { status: UserStatus.ACTIVE })
      .getMany();

    const remainingAdmins = candidates.filter(
      (candidate) => candidate.id !== excludeUserId && UsersService.isAdministrator(candidate),
    );

    if (remainingAdmins.length === 0) {
      throw new ForbiddenError('users.would_leave_no_active_administrator');
    }
  }

  /**
   * Remove somebody from a tenant.
   *
   * Not "delete the user". One person has one identity across the whole platform — `users.email`
   * is globally unique and a password and MFA factors belong to a human being, not to each
   * customer they work with — so deleting the row on behalf of one tenant would destroy that
   * person's access to every other tenant they belong to. That is what this did.
   *
   * What actually happens: the membership is revoked, the roles they held IN THIS TENANT are
   * dropped, and the identity itself is deleted only when this was their last membership, i.e.
   * when nothing else on the platform refers to them any more.
   *
   * There was also no way to do this at all: `MembershipService.revoke` existed and was called
   * from nowhere, so a tenant could add people and never remove them.
   */
  /**
   * The actor must outrank the person they act on.
   *
   * Assigning a role was already limited to roles the actor could hold themselves
   * (`RolesService.assertCanAssignRole`). Every OTHER administrative action on a person — changing
   * their e-mail, resetting their password, closing their sessions, blocking, deleting, renaming —
   * skipped that rule, so a user holding only `users:edit` could rewrite an ADMINISTRATOR's e-mail
   * and, with a reset sent to the new address, take the account over (audit 2026-10-31, USR-01).
   *
   * The rule is the same one assignment uses, applied to each role the target holds: if the actor
   * could not have granted the target's roles, the actor cannot manage the target. Acting on
   * oneself is governed by the self-service flows, not by this check.
   */
  private assertActorOutranks(actor: AuthenticatedUser, target: User): void {
    if (actor.id === target.id) return;
    for (const role of target.roles ?? []) {
      this.rolesService.assertCanAssignRole(actor, role);
    }
  }

  async remove(id: string, organizationId: string, actor: AuthenticatedUser): Promise<void> {
    const actorId = actor.id;
    const user = await this.findMemberToAdminister(id, organizationId);

    if (actorId && actorId === id) {
      throw new ForbiddenError('users.you_cannot_delete_your_own_account');
    }
    this.assertActorOutranks(actor, user);

    const isSystemUser = (user.roles ?? []).some((role) => role.isSystemRole);
    if (isSystemUser) {
      throw new ForbiddenError('users.user_holding_system_role_cannot_deleted');
    }

    if (UsersService.isAdministrator(user)) {
      await this.assertOrganizationRetainsAdministrator(organizationId, id);
    }

    // Their sessions carry a tenant and a permission set that are about to stop applying, and are
    // ended while they are still this company's member: a company ends the sessions of its members
    // and nobody else's (`RefreshTokenRowSecurity1790201500000`). If the removal below then fails,
    // the person is still a member and simply signs in again: the safe direction.
    await this.sessionService.terminateAllSessions(id);

    await this.db.transaction(async (manager) => {
      // Drop only the roles scoped to this tenant. A platform role (null organization) and roles
      // held in other tenants are none of this tenant's business, and the scoped writer never
      // reads them.
      // role-assignment-allow: an empty list only REMOVES this tenant's roles; it grants nothing.
      await replaceRolesInOrganization(manager, id, organizationId, []);

      // The membership goes; if they belong to another company, their home company moves to one
      // of those (otherwise `resolveOrganizationContext` would reject every request they make),
      // and this company is not told which. If nobody else has them — no other membership, and
      // their home was this company — the identity goes with it. All of that is the database's to
      // decide, under the person's lock (`membership_leave`, `UserRowSecurity1790201900000`): a
      // company deleting the identity itself used to delete a person homed in another company that
      // had no membership row there.
      await this.membershipService.leave(id, organizationId, manager);
    });

    await this.userCacheService.clearUserSession(id);
  }

  /**
   * A user, with no roles and no tenant context.
   *
   * For callers that need the identity itself — a first name for an email, an address for an
   * OTP — and have no business loading an authorization graph to get it.
   */
  async findBasicById(id: string): Promise<User | null> {
    // tenant-scope-guard-allow: `users` es global; una identidad sin roles ni datos de empresa,
    // para quien ya sabe qué persona es (el código de un solo uso de quien inicia sesión).
    return this.userRepository.findOne({ where: { id } });
  }

  /**
   * One user, with the roles and permissions they hold IN ONE TENANT.
   *
   * `organizationId` is required, and that is the fix. This method backs `GET /users/profile`
   * and loaded `relations: ['roles']` with no filter, then flattened `permissions` across every
   * role the person held anywhere — so an accountant working for two customers received, in
   * their own profile, the roles and permission names they hold at the OTHER customer. That
   * discloses both the existence of the commercial relationship and the level of access, and it
   * contradicts the scoping `UserIdentityService.permissionsFor` and `TokenService.buildSafeUser`
   * already apply on every other path.
   *
   * A role with a null `organization_id` is a platform role and applies everywhere by design.
   */
  async findOne(id: string, organizationId: string): Promise<User> {
    const user = await this.userRepository
      .createQueryBuilder('user')
      .leftJoinAndSelect(
        'user.roles',
        'role',
        'role.organizationId = :organizationId OR role.organizationId IS NULL',
        { organizationId },
      )
      .where('user.id = :id', { id })
      .getOne();

    if (!user) {
      throw new NotFoundError('users.user_id_not_found', { id });
    }

    // The organization shown is the one the request is acting in, not the user's home tenant.
    user.organization = (await this.orgRepository.findOneBy({ id: organizationId })) ?? undefined;
    user.permissions = [...new Set((user.roles ?? []).flatMap((role) => role.permissions ?? []))];

    return user;
  }

  /**
   * A user this tenant may administer, resolved by MEMBERSHIP.
   *
   * The single source of "does this tenant have authority over this user". Every mutating
   * administration method goes through it, so the tenant check exists in one place rather than as
   * a `where: { id, organizationId }` repeated at eight call sites — which is how it came to mean
   * something different from what authentication meant by the same question.
   */
  async findOneByOrg(id: string, organizationId: string): Promise<User> {
    const user = await this.userRepository
      .createQueryBuilder('user')
      .innerJoin(
        UserOrganization,
        'membership',
        'membership.user_id = user.id AND membership.organization_id = :organizationId',
        { organizationId },
      )
      // Roles for THIS tenant. Without the join `GET /users/:id` returned a user whose `roles`
      // and `permissions` were always empty — the DTO substitutes `[]` for a missing relation —
      // so the detail screen could never show what a member is actually allowed to do. Scoped
      // like everywhere else, so a role held at another customer is neither shown nor acted on.
      .leftJoinAndSelect(
        'user.roles',
        'role',
        'role.organizationId = :organizationId OR role.organizationId IS NULL',
        { organizationId },
      )
      .where('user.id = :id', { id })
      .getOne();

    if (!user) {
      throw new NotFoundError('users.user_id_not_found_your_organization', { id });
    }
    user.permissions = [...new Set((user.roles ?? []).flatMap((role) => role.permissions ?? []))];
    await this.applyMembershipStatus([user], organizationId);
    return user;
  }

  /**
   * Same check, with the relations the mutating paths need: the roles the company granted. Not the
   * member's credentials: they are the person's, and no administrator reads them
   * (`UserSecurityRowSecurity1790201800000`). What a company may do to them — send a reset link,
   * end every session — is a bounded function of its own.
   */
  private async findMemberToAdminister(id: string, organizationId: string): Promise<User> {
    const user = await this.userRepository
      .createQueryBuilder('user')
      .innerJoin(
        UserOrganization,
        'membership',
        'membership.user_id = user.id AND membership.organization_id = :organizationId',
        { organizationId },
      )
      .leftJoinAndSelect(
        'user.roles',
        'roles',
        'roles.organizationId = :organizationId OR roles.organizationId IS NULL',
        { organizationId },
      )
      .where('user.id = :id', { id })
      .getOne();

    if (!user) {
      throw new NotFoundError('users.user_id_not_found_in_your_organization', { id });
    }
    return user;
  }

  /**
   * Change what this tenant lets a member do.
   *
   * Two different acts share this endpoint, and which one happens depends on whose account it is:
   *
   *  - In the person's HOME organization, the account status itself changes. That organization
   *    created the identity and answers for it, so blocking there blocks the account everywhere —
   *    and every live session is ended on the spot, sockets included.
   *  - In any OTHER tenant, only the membership changes. Blocking or deactivating suspends the
   *    person's access to THIS tenant and leaves the account, and their work for everyone else,
   *    untouched. That tenant never had authority over the identity; it has full authority over
   *    access to itself.
   */
  async updateUserStatus(
    id: string,
    status: UserStatus,
    organizationId: string,
    actor: AuthenticatedUser,
  ): Promise<User> {
    const actorId = actor.id;
    const user = await this.findMemberToAdminister(id, organizationId);
    this.assertActorOutranks(actor, user);

    if (actorId && actorId === id && status !== UserStatus.ACTIVE) {
      throw new ForbiddenError('users.you_cannot_deactivate_block_your_own');
    }

    // Losing ACTIVE means losing administrative standing.
    if (status !== UserStatus.ACTIVE && UsersService.isAdministrator(user)) {
      await this.assertOrganizationRetainsAdministrator(organizationId, id);
    }

    if (!this.isHomeOrganization(user, organizationId)) {
      if (status === UserStatus.PENDING) {
        throw new BadRequestError('users.pending_status_only_home_organization');
      }
      if (status === UserStatus.ACTIVE) {
        await this.membershipService.reinstate(id, organizationId);
      } else {
        await this.membershipService.suspend(id, organizationId);
      }
      await this.applyMembershipStatus([user], organizationId);
      return user;
    }

    user.status = status;
    await saveIdentity(this.userRepository.manager, user);

    if (status === UserStatus.ACTIVE) {
      await this.userCacheService.clearUserSession(id);
    } else {
      // Ends every session for real: refresh families revoked, the denylist written, the token
      // version bumped and the WebSocket hung up. Bumping the version alone left the refresh rows
      // and the sockets alive.
      await this.sessionService.terminateAllSessions(id);
    }
    return user;
  }

  async resetPassword(id: string, organizationId: string, actor: AuthenticatedUser): Promise<void> {
    const user = await this.findMemberToAdminister(id, organizationId);
    this.assertActorOutranks(actor, user);
    // Credentials belong to the identity; only the organization that owns it may reset them.
    this.assertHomeOrganization(user, organizationId);

    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

    // Written by `user_password_reset_issue`, which also refuses, in the database, a person whose
    // home is not this request's company. Every person has a row (`users_open_credential`).
    if (!(await this.credentials.issuePasswordReset(id, tokenHash, 3600))) {
      throw new Error(`No credentials row for ${id}: every person has one (users_open_credential).`);
    }
    await this.userCacheService.clearUserSession(id);

    try {
      await this.mailService.sendPasswordResetEmail(user, rawToken, '1h');
    } catch (error) {
      // H14 FIX: Do not log email in plain. Use structured logging without PII.
      this.logger.error(
        { event: 'password_reset_email_not_queued', userId: user.id },
        `Failed to queue the password reset email: ${(error as Error).message}`,
      );

      // The token stays. It used to be cleared here, which made sense when the send was a direct
      // SMTP call that had definitively failed; now delivery is a queued job with retries, so
      // destroying the token would invalidate a link the queue is still going to deliver. What
      // reaches this branch is a queue outage, and the administrator can simply try again.
      throw new Error(
        'No se pudo encolar el correo de restablecimiento. Inténtalo de nuevo en unos minutos.',
      );
    }
  }

  // -----------------------------------------------------------------------
  // H-01 FIX: Secure email-change flow
  // Requires step-up (current password) + confirmation token sent to new address.
  // The live email is never updated until the user clicks the link.
  // Sessions are invalidated after the switch so stolen tokens cannot persist.
  // (OWASP ASVS V2/V3; OWASP Forgot Password Cheat Sheet; CWE-620/CWE-287)
  // -----------------------------------------------------------------------

  /**
   * Begin an email change. The new address is not applied until its owner clicks the link.
   *
   * @param alreadyReauthenticated  the caller has already proved identity through StepUpGuard,
   *   so no password is demanded here. Passed explicitly by the controller.
   *
   * This used to be expressed as `if (dto.currentPassword !== 'STEP_UP_VERIFIED')` — a literal
   * sentinel inside the field that carries the secret. Guarded by StepUpGuard it was not
   * exploitable over HTTP, but it is a backdoor by construction: any internal caller, or any
   * future route that reaches this service without the guard, skips the password check by sending
   * one magic string. Whether re-authentication has happened is a fact about the CALL, so it is
   * now a parameter of the call.
   */
  async requestEmailChange(
    userId: string,
    dto: RequestEmailChangeDto,
    alreadyReauthenticated = false,
  ): Promise<void> {
    // tenant-scope-guard-allow: la propia cuenta del llamante, al pedir un cambio de correo.
    const user = await this.userRepository.findOne({
      where: { id: userId },
      relations: ['security'],
    });
    if (!user || !user.security) throw new UnauthorizedException(AuthError.USER_NOT_FOUND);

    if (!alreadyReauthenticated) {
        if (!user.security.passwordHash) throw new UnauthorizedException(AuthError.INVALID_CREDENTIALS);
        const passwordValid = await this.passwordService.verify(user.security.passwordHash, dto.currentPassword);
        if (!passwordValid) throw new UnauthorizedError('users.incorrect_credentials');
    }

    // Unicidad del correo, que es GLOBAL en el producto: una persona tiene una sola cuenta aunque
    // trabaje para varias empresas. Quién tiene la dirección puede no ser nadie que esta persona ni
    // esta empresa vean: la función acotada (`user_mail_recipient`).
    const conflict = await this.people.addressedBy(dto.newEmail);
    if (conflict) {
      // Return generic message to avoid leaking email enumeration
      throw new BadRequestError('users.email_change_could_not_completed');
    }

    const raw = crypto.randomBytes(32).toString('hex');
    user.security.emailChangeToken = crypto.createHash('sha256').update(raw).digest('hex');
    user.security.emailChangeTarget = dto.newEmail;
    user.security.emailChangeExpires = new Date(Date.now() + 15 * 60_000); // 15 min TTL
    await saveIdentity(this.userRepository.manager, user);

    await this.mailService.sendEmailChangeConfirmation(dto.newEmail, raw, user.firstName);
  }

  async confirmEmailChange(userId: string, dto: ConfirmEmailChangeDto): Promise<void> {
    // tenant-scope-guard-allow: la propia cuenta del llamante, al confirmar el cambio de correo.
    const user = await this.userRepository.findOne({
      where: { id: userId },
      relations: ['security'],
    });

    if (
      !user?.security?.emailChangeToken ||
      !user.security.emailChangeTarget ||
      !user.security.emailChangeExpires
    ) {
      throw new BadRequestError('users.no_pending_email_change');
    }

    if (user.security.emailChangeExpires < new Date()) {
      throw new BadRequestError('users.confirmation_link_has_expired_request_new');
    }

    const tokenHash = crypto.createHash('sha256').update(dto.token).digest('hex');
    const stored = Buffer.from(user.security.emailChangeToken);
    const supplied = Buffer.from(tokenHash);
    if (stored.length !== supplied.length || !crypto.timingSafeEqual(stored, supplied)) {
      throw new BadRequestError('users.invalid_confirmation_token');
    }

    const previousEmail = user.email;

    user.email = user.security.emailChangeTarget;
    user.isEmailVerified = true;
    user.security.emailChangeToken = null;
    user.security.emailChangeTarget = null;
    user.security.emailChangeExpires = null;
    user.security.tokenVersion = (user.security.tokenVersion || 0) + 1;

    await saveIdentity(this.userRepository.manager, user);
    // Every other session ends for real, not only by version: the refresh families are revoked
    // and the sockets hung up.
    await this.sessionService.terminateAllSessions(userId);

    // Tell the address that is LOSING the account.
    //
    // Only the new address was ever notified, which is the wrong way round for the case that
    // matters: a hijacked session changing the email silently redirects password recovery and
    // locks the real owner out with no signal at all. The old address is the only channel the
    // attacker does not control by then. Delivery failure must not roll back a change the user
    // legitimately confirmed, so it is logged rather than thrown.
    try {
      await this.mailService.sendEmailChangedNotice(previousEmail, user.firstName, user.email);
    } catch (error) {
      this.logger.error(
        { event: 'email_change_notice_failed', userId },
        `Could not notify the previous address of an email change: ${(error as Error).message}`,
      );
    }
  }

  /**
   * What this user has done, from the audit trail.
   *
   * This returned `[]` unconditionally. The endpoint was published, permission-gated and
   * commented about IDOR prevention, and the screen behind it always rendered empty — while
   * `AuditTrailService` had been recording these very actions all along. The tenant check stays:
   * it is what stops a privileged user reading another tenant's activity through a cross-org id.
   */
  async getActivityLog(userId: string, organizationId: string): Promise<UserActivityEntry[]> {
    await this.findOneByOrg(userId, organizationId);

    const entries = await this.auditTrailService.findByActor(userId, organizationId);

    return entries.map((entry) => ({
      id: entry.id,
      action: entry.actionType,
      entity: entry.entity,
      entityId: entry.entityId ?? null,
      at: entry.timestamp,
      ipAddress: entry.ipAddress ?? null,
      details: (entry.newValue as Record<string, unknown> | null) ?? null,
    }));
  }

  /**
   * Send a pending member's invitation again, with a new link (QA B-02).
   *
   * The only way to reach somebody whose email was lost or whose link expired used to be inviting
   * them again, which did nothing. The previous link stops working: the token is rotated, so only
   * the newest email can activate the account.
   */
  async resendInvitation(userId: string, organizationId: string, actor: AuthenticatedUser): Promise<{ email: string; expiresAt: Date }> {
    const user = await this.userRepository.findOne({
      where: { id: userId, organizationId },
      relations: ['roles'],
    });
    if (!user) throw new NotFoundError('users.user_id_not_found_your_organization', { id: userId });
    if (user.status !== UserStatus.PENDING) {
      throw new ConflictError('users.invitation_not_pending', { email: user.email });
    }
    // Re-sending re-delegates the roles the invitation carries: the same limit as inviting.
    for (const role of user.roles ?? []) this.rolesService.assertCanAssignRole(actor, role);

    const rawInvitationToken = crypto.randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + INVITATION_LIFETIME_MS);
    await this.userRepository.update(
      { id: user.id, organizationId, status: UserStatus.PENDING },
      {
        invitationToken: crypto.createHash('sha256').update(rawInvitationToken).digest('hex'),
        invitationTokenExpires: expiresAt,
      },
    );
    await this.mailService.sendUserInvitation(user, rawInvitationToken);
    return { email: user.email, expiresAt };
  }

  /**
   * Invite somebody to a tenant.
   *
   * Two cases, and only one of them used to work.
   *
   * A person with no account anywhere gets one, plus a membership and the assigned role. That is
   * what the previous implementation did.
   *
   * A person who already has an account — at ANY tenant on the platform — is added to this one:
   * a membership row and a role in this organization, against their existing identity. Previously
   * this created a second `users` row, and `users.email` carries a global unique constraint, so
   * the insert failed with `duplicate key value violates unique constraint
   * "UQ_97672ac88f789774dd47f7c8be3"` — a 500 with a database error in it. The pre-check could
   * never catch it, because it looked up `{ email, organizationId }` and the conflicting row
   * belongs to a different organization. For a product sold to many tenants in one region, an
   * accountant working with two clients is the normal case, not an edge one.
   *
   * One identity per person is also what credentials require: a password, a TOTP secret and a set
   * of backup codes belong to a human being, not to each customer they work with.
   */
  async inviteUser(
    inviteUserDto: InviteUserDto,
    organizationId: string,
    actor: AuthenticatedUser,
  ): Promise<User> {
    const { email, firstName, lastName, roleId } = inviteUserDto;

    const role = await this.rolesService.findOne(roleId, organizationId);
    if (!role) {
      this.logger.warn({ event: 'invite_role_not_found', organizationId, requestedRole: roleId }, 'Invite role not found');
      throw new BadRequestError('users.invitation_could_not_sent_with_details');
    }

    // An invitation grants a role, so it is a privilege delegation and carries the same limit
    // `updateUser` applies: nobody may hand out rights they do not hold themselves.
    //
    // This check was missing here and in `addExistingUserToOrganization`. An operator holding
    // just `users:create` could invite an address they control as ADMINISTRATOR — a role carrying
    // '*' — and take over the tenant. The MANAGE_USERS step-up in front of the route does not
    // help: it proves who the caller is, not what they are entitled to give away.
    //
    // This comment used to end by calling those "the only other two places a role is assigned".
    // They were not: `IdentityProvider.defaultRoleId` decides the role every user JIT-provisioned
    // through enterprise SSO is created with, it was taken straight from a request body, and it
    // sat behind `settings:edit_company` — a permission that implies nothing about managing
    // people. A later audit found it precisely because the sentence was believed.
    //
    // An inventory of call sites cannot live in prose, so it does not: `verify:role-assignment`
    // fails the build when a site writes a role without passing this check.
    this.rolesService.assertCanAssignRole(actor, role);

    // Platform-wide, not organization-scoped. The unique constraint is platform-wide, so a
    // lookup that is not tells you nothing about whether the insert can succeed. Nothing but the
    // id and what the email needs: the inviting tenant has no business with the rest, and the
    // person may be nobody it sees (`user_mail_recipient`, `UserRowSecurity1790201900000`).
    const existingUser = await this.people.addressedBy(email);

    // Somebody already in THIS organization — a member, or invited and not yet in. Saying so is
    // not an oracle: the administrator can read this tenant's member list. Saying nothing was
    // (QA B-02): the second invitation answered 201, sent nothing, and looked like it had worked.
    // Whether the address has an account at any OTHER tenant stays unsaid, as before.
    if (existingUser && (await this.membershipService.hasMembershipRow(existingUser.id, organizationId))) {
      // One of this company's people: their row is the company's to read.
      const member = await this.userRepository.findOne({ where: { id: existingUser.id }, select: ['id', 'status', 'organizationId'] });
      const pendingHere = member?.status === UserStatus.PENDING && member.organizationId === organizationId;
      throw new ConflictError(pendingHere ? 'users.invitation_already_pending' : 'users.already_member', { email });
    }

    if (existingUser) {
      // An existing account is ASKED, not added. See `OrganizationInvitationsService`.
      const invitation = await this.invitations.invite(existingUser, organizationId, role, actor);
      return UsersService.invitationReceipt(invitation?.id ?? existingUser.id, inviteUserDto, role, organizationId);
    }

    // M-03 FIX: Persist only a SHA-256 hash of the invitation token (same approach as the
    // password-reset token). The raw token travels by email; a DB leak no longer allows
    // activating/taking over PENDING accounts.
    const rawInvitationToken = crypto.randomBytes(32).toString('base64url');
    const invitationTokenHash = crypto.createHash('sha256').update(rawInvitationToken).digest('hex');
    const tokenExpires = new Date(Date.now() + INVITATION_LIFETIME_MS);

    const newUser = this.userRepository.create({
      firstName,
      lastName,
      email,
      organizationId,
      roles: [role],
      status: UserStatus.PENDING,
      invitationToken: invitationTokenHash,
      invitationTokenExpires: tokenExpires,
      // No credentials row here: the database creates it with the person, when this transaction
      // commits (`users_open_credential`). It is theirs, and written as them when they accept.
    });

    const created = await this.db.transaction(async (manager) => {
        await this.saasService.enforceLimit(manager, organizationId, SaasResource.USERS);

        // A brand-new identity: its role list IS the one role granted here, so saving the
        // relation whole is correct — there is nothing elsewhere to overwrite.
        // identity-writes-allow: new identity, no roles in any other tenant yet.
        await manager.save(newUser);

        // The membership is written INSIDE the transaction. Written outside, it would survive a
        // rollback and grant access to a tenant for a user that was never created.
        await this.membershipService.grant(newUser.id, organizationId, manager);

        return newUser;
    });

    // Queued AFTER the transaction commits, and deliberately so.
    //
    // The invitation used to be sent inside it, which had the failure modes back to front: an
    // unreachable SMTP server rolled back a user that had been created correctly, while an email
    // queued before a later rollback would have invited somebody to an account that does not
    // exist. Committing first and queueing after is the only order where neither happens.
    //
    // A queue failure is logged rather than thrown: the member exists and can be re-invited, and
    // failing the request after a successful commit would tell the administrator the opposite of
    // what happened.
    try {
      await this.mailService.sendUserInvitation(created, rawInvitationToken);
    } catch (error) {
      this.logger.error(
        { event: 'invitation_email_not_queued', userId: created.id },
        `User created but the invitation could not be queued: ${(error as Error).message}`,
      );
    }

    return UsersService.invitationReceipt(created.id, inviteUserDto, role, organizationId);
  }

  /**
   * What `POST /users/invite` answers, built only from what the INVITER sent.
   *
   * The same shape whether the address was new or belonged to an existing account. It used to
   * return the existing account itself — its roles and permissions in every other tenant, its
   * home organization, its phone and whether it had a second factor — to anyone who could type
   * the address.
   */
  private static invitationReceipt(
    id: string,
    dto: InviteUserDto,
    role: Role,
    organizationId: string,
  ): User {
    return {
      id,
      email: dto.email,
      firstName: dto.firstName,
      lastName: dto.lastName,
      status: UserStatus.PENDING,
      organizationId,
      roles: [role],
      permissions: role.permissions ?? [],
      isEmailVerified: false,
      isPhoneVerified: false,
    } as unknown as User;
  }

  /**
   * Whether `organizationId` is the organization that owns this identity.
   *
   * The home organization created the account (or received it when the person left their
   * original one) and is the only tenant with authority over what every tenant shares: the email
   * address, the credentials, the account status and the sessions. Any other tenant administers
   * its own membership and the role it granted — nothing more.
   */
  private isHomeOrganization(user: Pick<User, 'organizationId'>, organizationId: string): boolean {
    return user.organizationId === organizationId;
  }

  private assertHomeOrganization(user: Pick<User, 'organizationId'>, organizationId: string): void {
    if (!this.isHomeOrganization(user, organizationId)) {
      throw new ForbiddenError('users.identity_managed_by_home_organization');
    }
  }

  /**
   * Change the address of an account this tenant OWNS.
   *
   * Restricted to the home organization. From any other tenant this was an account takeover in
   * two steps: point the address at a mailbox you control, then ask for a password reset.
   */
  async adminChangeEmail(
    userId: string,
    newEmail: string,
    organizationId: string,
    actor: AuthenticatedUser,
  ): Promise<void> {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!newEmail || !emailRegex.test(newEmail)) {
      throw new BadRequestError('users.invalid_email_format');
    }

    const user = await this.findMemberToAdminister(userId, organizationId);
    this.assertHomeOrganization(user, organizationId);
    this.assertActorOutranks(actor, user);

    const normalized = newEmail.trim().toLowerCase();
    // The address is global: whoever holds it may be nobody this company sees (`user_mail_recipient`).
    const existing = await this.people.addressedBy(normalized);
    if (existing && existing.id !== userId) {
      throw new BadRequestError('users.email_already_use_another_user');
    }

    const oldEmail = user.email;
    user.email = normalized;
    user.isEmailVerified = false;

    await saveIdentity(this.userRepository.manager, user);
    await this.sessionService.terminateAllSessions(userId);

    // The address LOSING the account is told, exactly as on the self-service path: it is the one
    // channel the new address's holder does not control.
    try {
      await this.mailService.sendEmailChangedNotice(oldEmail, user.firstName, normalized);
    } catch (error) {
      this.logger.error(
        { event: 'admin_email_change_notice_failed', userId },
        `Could not notify the previous address of an administrative email change: ${(error as Error).message}`,
      );
    }

    this.eventEmitter.emit('user.admin.email-changed', { userId, oldEmail, newEmail: normalized, organizationId });
  }

  /**
   * End every session of an account this tenant OWNS.
   *
   * Sessions belong to the identity, not to a tenant, so this is a home-organization act. Another
   * tenant that wants somebody out of ITS data suspends the membership (`updateUserStatus`),
   * which takes effect on their very next request without touching their work elsewhere.
   */
  // H-11: org is required so force-logout is always tenant-scoped (no IDOR).
  async forceLogout(userId: string, organizationId: string, actor: AuthenticatedUser): Promise<LocalizedMessage> {
    const user = await this.findMemberToAdminister(userId, organizationId);
    this.assertHomeOrganization(user, organizationId);
    this.assertActorOutranks(actor, user);

    await this.sessionService.terminateAllSessions(userId);

    this.eventEmitter.emit('user.force-logout', {
      userId,
      reason: 'Su sesión ha sido cerrada por un administrador.',
    });

    return { messageKey: 'users.user_session_has_closed' };
  }

  /**
   * Block and sign out — at the scope this tenant actually governs.
   *
   * The home organization blocks the account and ends every session. Any other tenant suspends
   * its own membership: the person loses access to this tenant immediately and keeps it
   * everywhere else.
   */
  async blockAndLogout(userId: string, organizationId: string, actor: AuthenticatedUser): Promise<LocalizedMessage> {
    const user = await this.findMemberToAdminister(userId, organizationId);
    this.assertActorOutranks(actor, user);

    if (UsersService.isAdministrator(user)) {
      await this.assertOrganizationRetainsAdministrator(organizationId, userId);
    }

    if (!this.isHomeOrganization(user, organizationId)) {
      await this.membershipService.suspend(userId, organizationId);
      return { messageKey: 'users.membership_suspended' };
    }

    user.status = UserStatus.BLOCKED;
    await saveIdentity(this.userRepository.manager, user);
    await this.sessionService.terminateAllSessions(userId);

    this.eventEmitter.emit('user.force-logout', {
      userId,
      reason:
        'Su cuenta ha sido bloqueada y su sesión ha sido cerrada por un administrador.',
    });

    return { messageKey: 'users.user_has_blocked_their_session_closed' };
  }

  // --- Auth Abstraction Methods ---

  /**
   * The identity a password sign-in checks the credential against: the person and their security,
   * in one query, and nothing of theirs that a company or the person owns.
   *
   * The address comes from the request and nothing is proven yet, so this claims no person: their
   * roles and companies are read after the credential, by `findUserByIdForAuth`. Reading them here
   * also cost an unknown address nothing and a real one a unit of work of its own, a difference in
   * time that tells whether an address is registered — which `AuthService.login` equalises for the
   * password check and must not reopen around it.
   *
   * Both through bounded functions, in one statement: whom the address names, and what the lockout
   * email needs of them (`user_mail_recipient`, `UserRowSecurity1790201900000`), and their credential
   * (`user_sign_in_credential`, `UserSecurityRowSecurity1790201800000`). A person's row is theirs,
   * and nobody is proven yet. One round trip for a real address and for an unknown one alike.
   */
  async findCredentialsForSignIn(email: string): Promise<SignInCandidate | null> {
    const [row] = (await this.db.query(
      `SELECT r.id, r.email, r.first_name AS "firstName", r.preferred_language AS "preferredLanguage",
              (SELECT row_to_json(c) FROM public.user_sign_in_credential(r.id) AS c) AS credential
         FROM public.user_mail_recipient($1) AS r`,
      [email],
    )) as Array<AddressedPerson & { credential: { credential_hash: string | null; locked_until: string | null } | null }>;
    if (!row) return null;
    const { credential: found, ...person } = row;
    const credential: SignInCredential | null = found
      ? { passwordHash: found.credential_hash, lockoutUntil: found.locked_until ? new Date(found.locked_until) : null }
      : null;
    return { ...person, credential };
  }

  /**
   * The principal of a person whose address is already proven: a verified social or enterprise
   * assertion, a redeemed invitation. As `findUserByIdForAuth`, which it is.
   */
  async findUserForAuth(email: string): Promise<User | null> {
    const found = await this.people.addressedBy(email);
    return found ? this.findUserByIdForAuth(found.id) : null;
  }

  /**
   * A person's principal: their identity, security, every role they hold in every company, and
   * the companies they may act in.
   *
   * In the person's unit of work (AUDIT-008). Their roles and assignments are theirs
   * (`RoleRowSecurity1790201100000`, `UserRoleRowSecurity1790201200000`), and authentication runs
   * before any company is in play: in a request of one company the policies would show only that
   * company's roles, and outside any unit of work, none. The per-company view is taken afterwards,
   * from the whole set (`UserIdentityService.permissionsFor`). Inside a unit that already acts for
   * this person it is reused. `id` must come from something proven: a verified token, session,
   * credential or passkey.
   */
  async findUserByIdForAuth(id: string): Promise<User | null> {
    return this.db.withinPerson(id, async () => {
      const user = await this.userRepository.createQueryBuilder('user')
        .where('user.id = :id', { id })
        .leftJoinAndSelect('user.roles', 'roles')
        .leftJoinAndSelect('user.security', 'security')
        .getOne();

      if (!user) return null;

      user.organization = user.organizationId
        ? (await this.orgRepository.findOneBy({ id: user.organizationId })) ?? undefined
        : undefined;

      // Multi-tenant enrichment: every organization the user can act in.
      user.organizations = await this.findAccessibleOrganizations(id, user.organization);

      return user;
    });
  }

  /**
   * The organizations a user may act in.
   *
   * This was a raw SQL join written inline here, wrapped in a try/catch that fell back to the
   * active organization on any error — which meant a broken query degraded silently into
   * single-tenant behaviour and nobody found out. The membership table now has an owner
   * (`MembershipService`), one that writes it as well as reads it, and a failure is a failure.
   */
  private async findAccessibleOrganizations(
    userId: string,
    activeOrg?: Organization,
  ): Promise<Array<{ id: string; legalName: string; slug: string }>> {
    // In the person's unit of work: their memberships are theirs (AUDIT-008), and authentication
    // runs before any company is in play — in a request of one company, the policies would show
    // only that one's. Inside a unit that already acts for this person, it is reused.
    const memberships = await this.db.withinPerson(userId, () => this.membershipService.listFor(userId, activeOrg?.id ?? null));
    return memberships.map(({ id, legalName, slug }) => ({ id, legalName, slug }));
  }

  /**
   * Persist an identity's own attributes. Never its roles: those are written per tenant through
   * `replaceRolesInOrganization`, because a caller holding a tenant-filtered role list would
   * otherwise delete the person's roles everywhere else (see `identity-writes.ts`).
   */
  async save(user: User): Promise<User> {
    return saveIdentity(this.userRepository.manager, user);
  }

  /**
   * The phone number a person just proved they hold, recorded on their own row, as them. The code
   * was redeemed by `MfaOrchestratorService.verifyPhoneOtp` for exactly this number.
   */
  async recordVerifiedPhone(userId: string, phone: string): Promise<void> {
    await this.changeOwnRow(userId, { phone, isPhoneVerified: true });
  }

  /**
   * A federated identity bound to the person whose address its provider verified: the subject at
   * the provider, and the picture it gives when the account has none. As them: the assertion is the
   * proof (`SocialAuthService.validateOAuthLogin` decides whether this link may be made).
   */
  async linkFederatedIdentity(userId: string, providerSubject: string, picture: string | null): Promise<void> {
    await this.changeOwnRow(userId, { authProviderId: providerSubject, ...(picture ? { avatarUrl: picture } : {}) });
  }

  /**
   * One change a person makes to their own row, as them (`users_own_changes`): only while their
   * account is ACTIVE, and the row must be there to change. Each caller names its columns; there is
   * no generic update of a person, whose credentials and status have owners of their own.
   */
  private async changeOwnRow(userId: string, change: Pick<Partial<User>, 'phone' | 'isPhoneVerified' | 'authProviderId' | 'avatarUrl'>): Promise<void> {
    const changed = await this.db.withinPerson(userId, () =>
      // tenant-scope-guard-allow: the person's own row, as them.
      this.userRepository.update({ id: userId }, change),
    );
    if (!changed.affected) {
      throw new NotFoundError('users.user_id_not_found', { id: userId });
    }
  }
}
