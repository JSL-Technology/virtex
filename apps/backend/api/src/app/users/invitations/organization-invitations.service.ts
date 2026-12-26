import { Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { MEMBER_JOINED, MemberJoinedEvent } from '../events/member-joined.event';
import { EntityManager, Repository } from 'typeorm';
import {
  OrganizationInvitation,
  OrganizationInvitationStatus,
} from '../../organizations/entities/organization-invitation.entity';
import { Organization } from '../../organizations/entities/organization.entity';
import { MembershipService } from '../../organizations/services/membership.service';
import { User, UserStatus } from '../entities/user.entity/user.entity';
import { UserOrganization } from '../../organizations/entities/user-organization.entity';
import { RolesService } from '../../roles/roles.service';
import { AuthenticatedUser } from '../../security/principal';
import { Role } from '../../roles/entities/role.entity';
import { MailService } from '../../mail/mail.service';
import { UserCacheService } from '../../auth/modules/user-cache.service';
import { SaasService } from '../../saas/saas.service';
import { SaasResource } from '../../saas/enums/saas-resource.enum';
import { replaceRolesInOrganization } from '../persistence/identity-writes';
import { NotFoundError } from '../../i18n/localized.exception';
import { InjectTenantRepository, TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';
import { PeopleDirectory, type AddressedPerson } from '../persistence/people-directory';

/** How long an invitation stays answerable. Matches the set-your-password link of a new account. */
export const ORGANIZATION_INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** An invitation as its ADDRESSEE sees it: who is asking, for what, until when. */
export interface ReceivedInvitationView {
  id: string;
  organizationId: string;
  organizationName: string;
  roleName: string;
  invitedByName: string | null;
  expiresAt: Date;
  createdAt: Date;
}

/** An invitation as the INVITING tenant sees it. */
export interface SentInvitationView {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  roleId: string;
  roleName: string;
  expiresAt: Date;
  createdAt: Date;
}

/**
 * Invitations to an EXISTING account: a request its addressee accepts or declines.
 *
 * The inviting tenant learns nothing about the account from this — not its roles elsewhere, its
 * home organization, its phone or its second factor — and gains no authority over it until the
 * person accepts. What acceptance grants is exactly a membership and the one role the invitation
 * named, both in the inviting tenant.
 */
@Injectable()
export class OrganizationInvitationsService {
  private readonly logger = new Logger(OrganizationInvitationsService.name);

  constructor(
    @InjectTenantRepository(OrganizationInvitation)
    private readonly invitations: Repository<OrganizationInvitation>,
    private readonly membershipService: MembershipService,
    private readonly mailService: MailService,
    private readonly userCacheService: UserCacheService,
    private readonly saasService: SaasService,
    private readonly db: TenantUnitOfWork,
    private readonly rolesService: RolesService,
    /**
     * Whom a company has invited and who invited a person: neither is one of the people the reader
     * sees (`UserRowSecurity1790201900000`).
     */
    private readonly people: PeopleDirectory,
    /** The inviter hears that the invitation was accepted (QA R3-M09). Optional for hand-built suites. */
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  /**
   * Ask an existing account to join `organizationId` with `role`.
   *
   * Idempotent per person and tenant: a second invitation while one is pending refreshes the role
   * and the expiry of the first instead of stacking a new request. Already being a member is not an
   * error and not an oracle — the same receipt comes back and nothing is sent.
   *
   */
  async invite(
    user: AddressedPerson,
    organizationId: string,
    role: Role,
    actor: AuthenticatedUser,
  ): Promise<OrganizationInvitation | null> {
    // Checked here as well as by the caller: an invitation IS a pending delegation, and this
    // service is the one place that records it.
    this.rolesService.assertCanAssignRole(actor, role);

    if (await this.membershipService.hasMembershipRow(user.id, organizationId)) {
      this.logger.log(
        { event: 'invite_existing_member', organizationId, userId: user.id },
        'Invitation for somebody who already belongs to this organization; nothing to do.',
      );
      return null;
    }

    const expiresAt = new Date(Date.now() + ORGANIZATION_INVITATION_TTL_MS);
    const pending = await this.invitations.findOne({
      where: { organizationId, userId: user.id, status: OrganizationInvitationStatus.PENDING },
    });

    const invitation = pending ?? this.invitations.create({ organizationId, userId: user.id });
    invitation.roleId = role.id;
    invitation.invitedById = actor.id;
    invitation.expiresAt = expiresAt;
    invitation.status = OrganizationInvitationStatus.PENDING;
    const saved = await this.invitations.save(invitation);

    const organization = await this.db
      .getRepository(Organization)
      .findOne({ where: { id: organizationId }, select: ['id', 'legalName'] });

    try {
      await this.mailService.sendOrganizationInvitationEmail(user, organization?.legalName ?? '');
    } catch (error) {
      // The invitation exists and is listed in the addressee's session; a queue outage must not
      // turn a recorded request into an error the administrator would retry into a duplicate.
      this.logger.error(
        { event: 'organization_invitation_email_not_queued', invitationId: saved.id },
        `Invitation recorded but its email could not be queued: ${(error as Error).message}`,
      );
    }

    return saved;
  }

  /**
   * The invitations waiting for this person's answer. Who invited them is a person of the inviting
   * company, not of theirs: their name, and nothing else, through `invitation_inviters`.
   */
  async listReceived(userId: string): Promise<ReceivedInvitationView[]> {
    const rows = await this.invitations
      .createQueryBuilder('inv')
      .innerJoin(Organization, 'org', 'org.id = inv.organizationId')
      .innerJoin(Role, 'role', 'role.id = inv.roleId')
      .where('inv.userId = :userId', { userId })
      .andWhere('inv.status = :status', { status: OrganizationInvitationStatus.PENDING })
      .andWhere('inv.expiresAt > now()')
      .select([
        'inv.id AS id',
        'inv.organizationId AS "organizationId"',
        'org.legalName AS "organizationName"',
        'role.name AS "roleName"',
        'inv.expiresAt AS "expiresAt"',
        'inv.createdAt AS "createdAt"',
      ])
      .orderBy('inv.createdAt', 'DESC')
      .getRawMany<Omit<ReceivedInvitationView, 'invitedByName'>>();
    const inviters = await this.people.invitersOf(rows.map((row) => row.id));
    return rows.map((row) => {
      const inviter = inviters.get(row.id);
      const invitedByName = inviter ? [inviter.firstName, inviter.lastName].filter(Boolean).join(' ').trim() : '';
      return { ...row, invitedByName: invitedByName || null };
    });
  }

  /**
   * The invitations this tenant has sent and nobody has answered yet. Whom it invited is not one of
   * its people until they accept: their address and name, and nothing else, through
   * `invitation_invitees`. An invitation whose addressee is gone is not listed.
   */
  async listSent(organizationId: string): Promise<SentInvitationView[]> {
    const rows = await this.invitations
      .createQueryBuilder('inv')
      .innerJoin(Role, 'role', 'role.id = inv.roleId')
      .where('inv.organizationId = :organizationId', { organizationId })
      .andWhere('inv.status = :status', { status: OrganizationInvitationStatus.PENDING })
      .andWhere('inv.expiresAt > now()')
      .select([
        'inv.id AS id',
        'inv.roleId AS "roleId"',
        'role.name AS "roleName"',
        'inv.expiresAt AS "expiresAt"',
        'inv.createdAt AS "createdAt"',
      ])
      .orderBy('inv.createdAt', 'DESC')
      .getRawMany<Omit<SentInvitationView, 'email' | 'firstName' | 'lastName'>>();
    const invitees = await this.people.inviteesOf(rows.map((row) => row.id));
    return rows.flatMap((row) => {
      const invitee = invitees.get(row.id);
      return invitee
        ? [{ ...row, email: invitee.email, firstName: invitee.firstName ?? '', lastName: invitee.lastName ?? '' }]
        : [];
    });
  }

  /**
   * Accept: the membership and the named role, in the inviting tenant, and nothing else.
   *
   * Everything is re-checked at acceptance rather than trusted from invitation time: the row must
   * still be pending, unexpired and addressed to THIS person, the role must still exist in the
   * inviting tenant, and the tenant must still have a seat. The writes happen as that tenant, so
   * the row-level policies that guard its data see the tenant they expect.
   */
  async accept(invitationId: string, userId: string): Promise<{ organizationId: string }> {
    const invitation = await this.findAnswerable(invitationId, userId);

    const member = await this.db.run(invitation.organizationId, () =>
      this.db.transaction(async (manager) => {
        const role = await manager.getRepository(Role).findOne({
          where: { id: invitation.roleId, organizationId: invitation.organizationId },
        });
        if (!role) {
          throw new NotFoundError('users.invitation_not_found_or_expired');
        }

        // The delegation check ran when the invitation was sent, against the inviter's rights at
        // that moment. A week later they may have lost them — been demoted, suspended, removed.
        // The grant happens NOW, so it is checked against who the inviter is now.
        await this.assertInviterMayStillGrant(manager, invitation, role);

        await this.saasService.enforceLimit(manager, invitation.organizationId, SaasResource.USERS);
        await this.membershipService.grant(userId, invitation.organizationId, manager);
        // role-assignment-allow: delegation re-checked just above by assertInviterMayStillGrant,
        // which calls rolesService.assertCanAssignRole against the inviter's CURRENT rights.
        await replaceRolesInOrganization(manager, userId, invitation.organizationId, [role.id]);

        const claimed = await manager.getRepository(OrganizationInvitation).update(
          { id: invitation.id, status: OrganizationInvitationStatus.PENDING },
          { status: OrganizationInvitationStatus.ACCEPTED, respondedAt: new Date() },
        );
        if (!claimed.affected) {
          // Answered concurrently; roll the grant back rather than apply it twice.
          throw new NotFoundError('users.invitation_not_found_or_expired');
        }

        // Who joined, read in the same transaction as the grant: the notice names the person the
        // grant was made to. It used to be read afterwards with its error swallowed, so a failed
        // read announced a member with no name and no address.
        const [row] = await manager.query<Array<{ firstName: string | null; lastName: string | null; email: string }>>(
          `SELECT "firstName", "lastName", email FROM users WHERE id = $1`,
          [userId],
        );
        if (!row) throw new NotFoundError('users.invitation_not_found_or_expired');
        return row;
      }),
    );

    await this.userCacheService.clearUserSession(userId);
    const joined: MemberJoinedEvent = {
      organizationId: invitation.organizationId,
      userId,
      name: [member.firstName, member.lastName].filter(Boolean).join(' '),
      email: member.email,
      invitedById: invitation.invitedById ?? null,
    };
    this.events?.emit(MEMBER_JOINED, joined);
    this.logger.log(
      { event: 'organization_invitation_accepted', invitationId, userId, organizationId: invitation.organizationId },
      'Invitation accepted',
    );
    return { organizationId: invitation.organizationId };
  }

  /**
   * The inviter must still be an active, unsuspended member of the tenant who may grant `role`.
   *
   * Otherwise the invitation is treated as gone: from the addressee's side, a request whose
   * sender no longer stands behind it is not a request.
   */
  private async assertInviterMayStillGrant(
    manager: EntityManager,
    invitation: OrganizationInvitation,
    role: Role,
  ): Promise<void> {
    if (!invitation.invitedById) {
      throw new NotFoundError('users.invitation_not_found_or_expired');
    }
    const inviter = await manager
      .getRepository(User)
      .createQueryBuilder('user')
      .innerJoin(
        UserOrganization,
        'membership',
        'membership.user_id = user.id AND membership.organization_id = :organizationId AND membership.suspended_at IS NULL',
        { organizationId: invitation.organizationId },
      )
      .leftJoinAndSelect(
        'user.roles',
        'roles',
        'roles.organizationId = :organizationId OR roles.organizationId IS NULL',
        { organizationId: invitation.organizationId },
      )
      .where('user.id = :id', { id: invitation.invitedById })
      .andWhere('user.status = :status', { status: UserStatus.ACTIVE })
      .getOne();
    if (!inviter) {
      throw new NotFoundError('users.invitation_not_found_or_expired');
    }
    const permissions = [...new Set((inviter.roles ?? []).flatMap((r) => r.permissions ?? []))];
    try {
      this.rolesService.assertCanAssignRole(
        { id: inviter.id, permissions } as AuthenticatedUser,
        role,
      );
    } catch {
      throw new NotFoundError('users.invitation_not_found_or_expired');
    }
  }

  /**
   * Decline. Nothing is granted and the inviting tenant sees the request disappear.
   *
   * Through `organization_invitation_decline`, for the person the connection acts for: the
   * addressee may read their invitation but not update it, since an update could also rewrite its
   * company or its role (AUDIT-008, `OrganizationInvitationRowSecurity1790200900000`). The function
   * changes only the status and the date, of this person's pending invitation.
   */
  async decline(invitationId: string, userId: string): Promise<void> {
    const invitation = await this.findAnswerable(invitationId, userId);
    const [{ declined }]: Array<{ declined: boolean }> = await this.db.query(
      `SELECT public.organization_invitation_decline($1) AS declined`,
      [invitation.id],
    );
    if (!declined) {
      // Answered or withdrawn between reading it and declining it.
      throw new NotFoundError('users.invitation_not_found_or_expired');
    }
  }

  /** Withdraw an invitation this tenant sent. */
  async revoke(invitationId: string, organizationId: string): Promise<void> {
    const result = await this.invitations.update(
      { id: invitationId, organizationId, status: OrganizationInvitationStatus.PENDING },
      { status: OrganizationInvitationStatus.REVOKED, respondedAt: new Date() },
    );
    if (!result.affected) {
      throw new NotFoundError('users.invitation_not_found_or_expired');
    }
  }

  /**
   * The invitation, if this person may still answer it.
   *
   * "Not found", "not yours", "already answered" and "expired" are one answer, so the endpoint
   * cannot be used to learn anything about invitations addressed to somebody else.
   */
  private async findAnswerable(invitationId: string, userId: string): Promise<OrganizationInvitation> {
    const invitation = await this.invitations.findOne({
      where: { id: invitationId, userId, status: OrganizationInvitationStatus.PENDING },
    });
    if (!invitation || invitation.expiresAt.getTime() <= Date.now()) {
      throw new NotFoundError('users.invitation_not_found_or_expired');
    }
    return invitation;
  }
}
