import { Organization } from '../../organizations/entities/organization.entity';
import { UserOrganization } from '../../organizations/entities/user-organization.entity';
import {
  OrganizationInvitation,
  OrganizationInvitationStatus,
} from '../../organizations/entities/organization-invitation.entity';
import { MembershipService } from '../../organizations/services/membership.service';
import { Role } from '../../roles/entities/role.entity';
import { RolesService } from '../../roles/roles.service';
import { User, UserStatus } from '../entities/user.entity/user.entity';
import { OrganizationInvitationsService } from './organization-invitations.service';
import { expectLocalizedError } from '../../i18n/testing/expect-localized-error';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';
import { AddressedPerson, PeopleDirectory } from '../persistence/people-directory';

/**
 * An invitation for an existing account is a REQUEST: nothing is granted until its addressee — and
 * only its addressee — accepts it. Proven against Postgres, because the whole point is which rows
 * exist afterwards.
 *
 * Each call is the request that makes it in production, as the application's role: the inviting
 * company invites and withdraws in its unit of work; the addressee lists and answers from their
 * own company (A), and acceptance writes as the inviting one. Companies, roles and people are fixtures.
 */

describeWithDb('OrganizationInvitationsService', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let service: Pick<OrganizationInvitationsService, 'invite' | 'revoke' | 'listReceived' | 'accept' | 'decline'>;
  let mail: { sendOrganizationInvitationEmail: jest.Mock };
  let orgA: { id: string };
  let orgB: { id: string };
  let adminRoleB: Role;
  let viewerRoleB: Role;
  let inviter: User;
  let directory: PeopleDirectory;

  const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  beforeAll(async () => {
    db = await openAppRoleHarness();

    const cache = { clearUserSession: jest.fn() };
    const membership = new MembershipService(
      db.uow.getRepository(UserOrganization),
      db.uow.getRepository(Organization),
      cache as never,
      { runAfterCommit: async (_manager: unknown, _describe: string, run: () => Promise<unknown>) => run() } as never,
    );
    mail = { sendOrganizationInvitationEmail: jest.fn() };
    const roles = new RolesService(db.uow.getRepository(Role), cache as never, { has: () => false } as never);
    const invitations = new OrganizationInvitationsService(
      db.uow.getRepository(OrganizationInvitation),
      membership,
      mail as never,
      cache as never,
      { enforceLimit: jest.fn() } as never,
      db.uow,
      roles,
      (directory = new PeopleDirectory(db.uow)),
    );
    /**
     * The addressee's own requests come from the company they are in — A, for every person here —
     * and act for them: their invitations are theirs to read (AUDIT-008), as in production, where
     * the request stamps the person.
     */
    const asAddressee = <T>(userId: string, work: () => Promise<T>) => db.asRequest(orgA.id, userId, work);
    service = {
      invite: (person, organizationId, role, by) => db.asTenant(organizationId, () => invitations.invite(person, organizationId, role, by)),
      revoke: (id, organizationId) => db.asTenant(organizationId, () => invitations.revoke(id, organizationId)),
      listReceived: (userId) => asAddressee(userId, () => invitations.listReceived(userId)),
      accept: (id, userId) => asAddressee(userId, () => invitations.accept(id, userId)),
      decline: (id, userId) => asAddressee(userId, () => invitations.decline(id, userId)),
    };

    orgA = { id: await createTestOrganization(db.admin, 'INV A') };
    orgB = { id: await createTestOrganization(db.admin, 'INV B') };
    adminRoleB = await db.admin.getRepository(Role).save({ name: `Admin ${unique()}`, permissions: ['*'], organizationId: orgB.id } as Role);
    viewerRoleB = await db.admin.getRepository(Role).save({ name: `Viewer ${unique()}`, permissions: ['invoices:read'], organizationId: orgB.id } as Role);

    inviter = await db.admin.getRepository(User).save({
      firstName: 'Admin', lastName: 'B', email: `inviter-${unique()}@example.test`,
      organizationId: orgB.id, status: UserStatus.ACTIVE, roles: [adminRoleB],
    } as unknown as User);
    await db.asTenant(orgB.id, () => membership.grant(inviter.id, orgB.id));
  });

  afterAll(async () => {
    // Every company the suite created, then the data source once: none was ever deleted (F-31).
    await deleteTestOrganizations(db?.admin, orgA?.id, orgB?.id);
    await db?.close();
  });

  /**
   * A person of A, as an invitation finds them: by their address, through the directory, which is
   * all an inviting company may know of somebody who is not one of its people.
   */
  async function personOfA(): Promise<AddressedPerson> {
    const email = `person-${unique()}@example.test`;
    await db.admin.getRepository(User).save({
      firstName: 'Ana', lastName: 'A', email,
      organizationId: orgA.id, status: UserStatus.ACTIVE,
    } as unknown as User);
    // A member of A: the database writes the membership of their home company with them (`users_join_home`).
    const found = await db.asTenant(orgB.id, () => directory.addressedBy(email));
    if (!found) throw new Error(`the directory does not find ${email}`);
    return found;
  }

  const actor = () => ({ id: inviter.id, permissions: ['*'] }) as never;
  const memberships = async (userId: string) =>
    (await db.admin.query(`SELECT organization_id FROM user_organizations WHERE user_id = $1`, [userId]))
      .map((r: { organization_id: string }) => r.organization_id);

  it('inviting grants NOTHING: no membership, no role, only a pending request and an email', async () => {
    const person = await personOfA();

    const invitation = await service.invite(person, orgB.id, viewerRoleB, actor());

    expect(invitation?.status).toBe(OrganizationInvitationStatus.PENDING);
    expect(await memberships(person.id)).toEqual([orgA.id]);
    expect(mail.sendOrganizationInvitationEmail).toHaveBeenCalled();
    expect((await service.listReceived(person.id)).map((i) => i.id)).toEqual([invitation!.id]);
  });

  it('re-inviting refreshes the pending request instead of stacking a second one', async () => {
    const person = await personOfA();
    const first = await service.invite(person, orgB.id, viewerRoleB, actor());
    const second = await service.invite(person, orgB.id, viewerRoleB, actor());
    expect(second!.id).toBe(first!.id);
  });

  it('only the addressee can accept, and acceptance grants exactly the membership and the role', async () => {
    const person = await personOfA();
    const other = await personOfA();
    const invitation = await service.invite(person, orgB.id, viewerRoleB, actor());

    await expectLocalizedError(service.accept(invitation!.id, other.id), 'users.invitation_not_found_or_expired');
    expect(await memberships(other.id)).toEqual([orgA.id]);

    await service.accept(invitation!.id, person.id);

    expect((await memberships(person.id)).sort()).toEqual([orgA.id, orgB.id].sort());
    const roles = await db.admin.query(`SELECT role_id FROM user_roles WHERE user_id = $1`, [person.id]);
    expect(roles.map((r: { role_id: string }) => r.role_id)).toEqual([viewerRoleB.id]);
  });

  it('an invitation cannot be answered twice', async () => {
    const person = await personOfA();
    const invitation = await service.invite(person, orgB.id, viewerRoleB, actor());
    await service.accept(invitation!.id, person.id);
    await expectLocalizedError(service.accept(invitation!.id, person.id), 'users.invitation_not_found_or_expired');
  });

  it('declining grants nothing and removes it from the list', async () => {
    const person = await personOfA();
    const invitation = await service.invite(person, orgB.id, viewerRoleB, actor());
    await service.decline(invitation!.id, person.id);
    expect(await memberships(person.id)).toEqual([orgA.id]);
    expect(await service.listReceived(person.id)).toEqual([]);
  });

  it('an expired invitation cannot be accepted', async () => {
    const person = await personOfA();
    const invitation = await service.invite(person, orgB.id, viewerRoleB, actor());
    await db.admin.query(`UPDATE organization_invitations SET expires_at = now() - interval '1 minute' WHERE id = $1`, [invitation!.id]);
    await expectLocalizedError(service.accept(invitation!.id, person.id), 'users.invitation_not_found_or_expired');
  });

  it('is refused at acceptance if the inviter no longer may grant the role', async () => {
    const person = await personOfA();
    const invitation = await service.invite(person, orgB.id, adminRoleB, actor());
    // The inviter is suspended in B after sending it.
    await db.admin.query(`UPDATE user_organizations SET suspended_at = now() WHERE user_id = $1 AND organization_id = $2`, [inviter.id, orgB.id]);
    try {
      await expectLocalizedError(service.accept(invitation!.id, person.id), 'users.invitation_not_found_or_expired');
      expect(await memberships(person.id)).toEqual([orgA.id]);
    } finally {
      await db.admin.query(`UPDATE user_organizations SET suspended_at = NULL WHERE user_id = $1 AND organization_id = $2`, [inviter.id, orgB.id]);
    }
  });

  it('a tenant can withdraw only the invitations it sent', async () => {
    const person = await personOfA();
    const invitation = await service.invite(person, orgB.id, viewerRoleB, actor());
    await expectLocalizedError(service.revoke(invitation!.id, orgA.id), 'users.invitation_not_found_or_expired');
    await service.revoke(invitation!.id, orgB.id);
    expect(await service.listReceived(person.id)).toEqual([]);
  });

  it('refuses to record an invitation for a role the actor could not grant', async () => {
    const person = await personOfA();
    await expect(
      service.invite(person, orgB.id, adminRoleB, { id: inviter.id, permissions: ['invoices:read'] } as never),
    ).rejects.toThrow();
  });
});
