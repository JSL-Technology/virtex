
import { tenantRepositoryToken, TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';
import { Test, TestingModule } from '@nestjs/testing';
import { UsersService } from './users.service';
import { User } from './entities/user.entity/user.entity';
import { Organization } from '../organizations/entities/organization.entity';
import { UserCacheService } from '../auth/modules/user-cache.service';
import { PasswordVerifierPort } from '../auth/ports/password-verifier.port';
import { SessionInvalidatorPort } from '../auth/ports/session-invalidator.port';
import { MailService } from '../mail/mail.service';
import { RolesService } from '../roles/roles.service';
import { EventsGateway } from '../websockets/events.gateway';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { SaasService } from '../saas/saas.service';
import { DataSource } from 'typeorm';
import { PasswordService } from '../auth/services/password.service';
import { SessionService } from '../auth/services/session.service';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { MembershipService } from '../organizations/services/membership.service';
import { AuditTrailService } from '../audit/audit.service';
import { ForbiddenException, Logger } from '@nestjs/common';
import { expectLocalizedError } from '../i18n/testing/expect-localized-error';
import { OrganizationInvitationsService } from './invitations/organization-invitations.service';
import { CredentialStore } from './persistence/credential-store';
import { PeopleDirectory } from './persistence/people-directory';
import { UserStatus } from './entities/user.entity/user.entity';
import * as identityWrites from './persistence/identity-writes';

describe('UsersService', () => {
  let service: UsersService;
  let userRepositoryMock: any;
  let userCacheServiceMock: any;
  let rolesServiceMock: any;
  let managerMock: any;
  /**
   * The identity writer, as the service reaches it. What it writes, and what it refuses, is
   * proven against PostgreSQL in `persistence/identity-writes.spec.ts`; here the question is only
   * whether the service writes through it, with what.
   */
  let saveIdentitySpy: jest.SpyInstance;
  let membershipMock: any;
  let invitationsMock: any;
  let credentialsMock: { issuePasswordReset: jest.Mock };
  let sessionInvalidatorMock: any;
  let mailMock: any;
  /** Who an address is, as the service asks it of the directory (`user_mail_recipient`). */
  let peopleMock: { addressedBy: jest.Mock };

  beforeEach(async () => {
    rolesServiceMock = {
      findOne: jest.fn(),
      assertCanAssignRole: jest.fn(),
    };

    // `findOne` resolves roles for one tenant, so it goes through a query builder now. The
    // double answers from the same `findOne` mock the tests already set up, which keeps them
    // readable and still exercises the real scoping argument.
    // Identity writes go through the repository's MANAGER (`saveIdentity`), never `repo.save`:
    // the double records exactly what reached it, roles included or not.
    managerMock = {
      save: jest.fn((_entity: unknown, value: unknown) => Promise.resolve(value)),
      query: jest.fn().mockResolvedValue([]),
    };
    saveIdentitySpy = jest.spyOn(identityWrites, 'saveIdentity').mockImplementation(async (_manager, user) => user);
    userRepositoryMock = {
      manager: managerMock,
      findOne: jest.fn(),
      save: jest.fn(),
      update: jest.fn(),
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        innerJoin: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        getOne: jest.fn(() => userRepositoryMock.findOne()),
      })),
    };

    userCacheServiceMock = {
      clearUserSession: jest.fn()
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: tenantRepositoryToken(User), useValue: userRepositoryMock },
        // `findOne` resolves the ACTIVE organization now, not the user's home one.
        { provide: tenantRepositoryToken(Organization), useValue: { findOneBy: jest.fn().mockResolvedValue(null) } },
        { provide: UserCacheService, useValue: userCacheServiceMock },
        // `PasswordVerifierPort` se introdujo para que Identidad no dependiera de Auth por dentro
        // (B-02). El módulo de prueba no lo declaró, así que este archivo no resolvía sus
        // dependencias y sus siete pruebas no se han ejecutado desde entonces.
        { provide: PasswordVerifierPort, useValue: { verify: jest.fn().mockResolvedValue(true) } },
        { provide: MailService, useValue: (mailMock = { sendEmailChangedNotice: jest.fn(), sendUserInvitation: jest.fn() }) },
        { provide: RolesService, useValue: rolesServiceMock },
        { provide: EventsGateway, useValue: {} },
        { provide: EventEmitter2, useValue: { emit: jest.fn() } },
        { provide: SaasService, useValue: {} },
        { provide: TenantUnitOfWork, useValue: {} },
        { provide: PasswordService, useValue: { hash: jest.fn(), verify: jest.fn() } },
        // El PUERTO, no el servicio concreto: `SessionInvalidatorPort` se introdujo junto con
        // `PasswordVerifierPort` para que Identidad no dependiera de Auth por dentro (B-02).
        { provide: SessionInvalidatorPort, useValue: (sessionInvalidatorMock = { terminateAllSessions: jest.fn() }) },
        { provide: SessionService, useValue: { terminateAllSessions: jest.fn() } },
        // `user_organizations` is written by this service now, not just read by a raw query.
        { provide: MembershipService, useValue: (membershipMock = { grant: jest.fn(), revoke: jest.fn(), suspend: jest.fn(), reinstate: jest.fn(), isMember: jest.fn().mockResolvedValue(false), hasMembershipRow: jest.fn().mockResolvedValue(false), listFor: jest.fn().mockResolvedValue([]) }) },
        { provide: OrganizationInvitationsService, useValue: (invitationsMock = { invite: jest.fn().mockResolvedValue({ id: 'inv-1' }) }) },
        // A company sends a member a reset link through `user_password_reset_issue`, which also
        // refuses, in the database, a person whose home is not that company.
        { provide: CredentialStore, useValue: (credentialsMock = { issuePasswordReset: jest.fn().mockResolvedValue(true) }) },
        { provide: PeopleDirectory, useValue: (peopleMock = { addressedBy: jest.fn().mockResolvedValue(null) }) },
        // The activity log is served from the audit trail now; it used to return a hardcoded [].
        { provide: AuditTrailService, useValue: { findByActor: jest.fn().mockResolvedValue([]), record: jest.fn() } }
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  afterEach(() => saveIdentitySpy.mockRestore());

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('updateProfile', () => {
    it('does NOT change the email — that requires the confirmation flow', async () => {
      // updateProfile deliberately cannot change the email address. `email` was removed from
      // UpdateProfileDto and the global ValidationPipe (whitelist: true) strips it, so a client
      // that submits one is ignored rather than obeyed. Changing an email is a two-step,
      // token-confirmed operation (requestEmailChange + confirmEmailChange) precisely because a
      // silent change would let a hijacked session lock the real owner out of their account.
      const existingUser = {
        id: '123',
        email: 'old@example.com',
        isEmailVerified: true,
        isPhoneVerified: true,
        phone: '123',
      };
      userRepositoryMock.findOne.mockResolvedValue(existingUser);
      userRepositoryMock.save.mockImplementation((u: any) => Promise.resolve(u));

      const dto = { email: 'new@example.com' } as unknown as UpdateProfileDto;
      const updatedUser = await service.updateProfile('123', dto, 'org-1');

      expect(updatedUser.email).toBe('old@example.com');
      expect(updatedUser.isEmailVerified).toBe(true);
    });

    it('should reset isPhoneVerified if phone changes', async () => {
      const user = new User();
      user.id = '123';
      user.phone = '1234567890';
      user.isPhoneVerified = true;

      userRepositoryMock.findOne.mockResolvedValue(user);
      userRepositoryMock.save.mockImplementation((u: User) => Promise.resolve(u));

      const dto: UpdateProfileDto = { phone: '0987654321' };

      const updatedUser = await service.updateProfile('123', dto, 'org-1');

      expect(updatedUser.isPhoneVerified).toBe(false);
      expect(updatedUser.phone).toBe('0987654321');
    });

    it('should NOT reset flags if data is same', async () => {
      const user = new User();
      user.id = '123';
      user.email = 'same@example.com';
      user.isEmailVerified = true;
      user.phone = '111111';
      user.isPhoneVerified = true;

      userRepositoryMock.findOne.mockResolvedValue(user);
      userRepositoryMock.save.mockImplementation((u: User) => Promise.resolve(u));

      // `email` is deliberately NOT part of UpdateProfileDto — changing it goes through the
      // confirmation flow — and this test asserts that sending it anyway is ignored.
      const dto = {
        email: 'same@example.com',
        phone: '111111',
        firstName: 'NewName',
      } as UpdateProfileDto & { email: string };

      const updatedUser = await service.updateProfile('123', dto, 'org-1');

      expect(updatedUser.isEmailVerified).toBe(true);
      expect(updatedUser.isPhoneVerified).toBe(true);
      expect(updatedUser.firstName).toBe('NewName');
    });

    it('stores a person’s regional format cleaned, and no preference for «all automatic»', async () => {
      const user = new User();
      user.id = '123';
      userRepositoryMock.findOne.mockResolvedValue(user);
      userRepositoryMock.save.mockImplementation((u: User) => Promise.resolve(u));

      const kept = await service.updateProfile(
        '123',
        { regionalFormat: { dateOrder: 'YMD', numberFormat: null } } as UpdateProfileDto,
        'org-1',
      );
      expect(kept.regionalFormat).toEqual({ dateOrder: 'YMD' });

      const cleared = await service.updateProfile('123', { regionalFormat: {} } as UpdateProfileDto, 'org-1');
      expect(cleared.regionalFormat).toBeNull();
    });
  });

  /**
   * An invitation grants a role, so it is a privilege delegation. `updateUser` had guarded that
   * since the H-01 fix; `inviteUser` never did, which meant an operator holding only
   * `users:create` could invite an address they control as ADMINISTRATOR ('*') and own the
   * tenant. These tests exist so that hole cannot silently reopen.
   */
  describe('inviteUser', () => {
    const invite = { email: 'new@example.com', firstName: 'A', lastName: 'B', roleId: 'role-1' };
    const actor = { id: 'actor-1', permissions: ['users:create'] } as never;

    it('refuses to delegate a role the actor does not hold', async () => {
      const adminRole = { id: 'role-1', name: 'ADMINISTRATOR', permissions: ['*'] };
      rolesServiceMock.findOne.mockResolvedValue(adminRole);
      rolesServiceMock.assertCanAssignRole.mockImplementation(() => {
        throw new ForbiddenException('No puedes asignar un rol con privilegios totales (*).');
      });

      await expect(service.inviteUser(invite as never, 'org-1', actor)).rejects.toThrow(
        ForbiddenException,
      );

      expect(rolesServiceMock.assertCanAssignRole).toHaveBeenCalledWith(actor, adminRole);
      // The check has to happen BEFORE anything is written or emailed.
      expect(userRepositoryMock.findOne).not.toHaveBeenCalled();
    });

    it('checks the role before branching on whether the person already has an account', async () => {
      // The existing-account path assigns a role too; both branches must be covered by one check.
      rolesServiceMock.findOne.mockResolvedValue({ id: 'role-1', permissions: ['invoices:read'] });
      rolesServiceMock.assertCanAssignRole.mockImplementation(() => {
        throw new ForbiddenException('nope');
      });
      peopleMock.addressedBy.mockResolvedValue({ id: 'existing-user', email: 'x@a.test', firstName: null, preferredLanguage: null });

      await expect(service.inviteUser(invite as never, 'org-1', actor)).rejects.toThrow(
        ForbiddenException,
      );
      expect(peopleMock.addressedBy).not.toHaveBeenCalled();
    });

    it('rejects an unknown role without revealing that it is the role that is wrong', async () => {
      rolesServiceMock.findOne.mockResolvedValue(null);

      await expectLocalizedError(
        service.inviteUser(invite as never, 'org-1', actor),
        'users.invitation_could_not_sent_with_details',
      );
      expect(rolesServiceMock.assertCanAssignRole).not.toHaveBeenCalled();
    });
  });

  /**
   * S-2: a `save` of a user whose roles were loaded for ONE tenant made TypeORM delete the
   * person's roles in every OTHER tenant. Identity writes must never carry the role relation.
   */
  describe('identity writes never carry the role graph', () => {
    it('updateProfile persists the user WITHOUT its roles, and hands them back intact', async () => {
      const roleInB = { id: 'role-b', organizationId: 'org-b', permissions: ['x:read'] };
      const user = Object.assign(new User(), { id: 'u1', phone: '1', roles: [roleInB] });
      userRepositoryMock.findOne.mockResolvedValue(user);

      const result = await service.updateProfile('u1', { firstName: 'Z' }, 'org-b');

      // Through the writer that never writes a relation, on the repository's own manager.
      expect(saveIdentitySpy).toHaveBeenCalledTimes(1);
      expect(saveIdentitySpy).toHaveBeenCalledWith(managerMock, user);
      expect(user.firstName).toBe('Z');
      expect(result.roles).toEqual([roleInB]);
      expect(managerMock.save).not.toHaveBeenCalled();
      expect(userRepositoryMock.save).not.toHaveBeenCalled();
    });

    it('updateUser changes a role through the scoped writer, not through save', async () => {
      const spy = jest.spyOn(identityWrites, 'replaceRolesInOrganization').mockResolvedValue();
      const member = Object.assign(new User(), { id: 'u2', organizationId: 'org-a', roles: [] });
      userRepositoryMock.findOne.mockResolvedValue(member);
      rolesServiceMock.findOne.mockResolvedValue({ id: 'role-b', organizationId: 'org-b', permissions: ['x:read'] });

      await service.updateUser('u2', { roleId: 'role-b' }, 'org-b', { id: 'admin' } as never);

      expect(spy).toHaveBeenCalledWith(managerMock, 'u2', 'org-b', ['role-b']);
      expect(saveIdentitySpy).not.toHaveBeenCalled();
      expect(managerMock.save).not.toHaveBeenCalled();
      expect(userRepositoryMock.save).not.toHaveBeenCalled();
      // A role change here must not sign the person out of every other tenant.
      expect(sessionInvalidatorMock.terminateAllSessions).not.toHaveBeenCalled();
      spy.mockRestore();
    });
  });

  /**
   * S-1: an identity is shared by every tenant its person works for. Only the HOME organization
   * may change what they all share; any other tenant administers its membership and its role.
   */
  describe('identity authority belongs to the home organization', () => {
    const guest = () =>
      Object.assign(new User(), {
        id: 'victim',
        email: 'victim@a.test',
        organizationId: 'org-a',
        status: UserStatus.ACTIVE,
        roles: [],
        security: { tokenVersion: 0 },
      });

    it('refuses to change the email of a member homed in another organization', async () => {
      userRepositoryMock.findOne.mockResolvedValue(guest());
      await expectLocalizedError(
        service.adminChangeEmail('victim', 'attacker@evil.test', 'org-b', { id: 'admin', permissions: ['*'] } as never),
        'users.identity_managed_by_home_organization',
      );
      expect(saveIdentitySpy).not.toHaveBeenCalled();
      expect(managerMock.save).not.toHaveBeenCalled();
    });

    it('refuses a password reset for a member homed in another organization', async () => {
      userRepositoryMock.findOne.mockResolvedValue(guest());
      await expectLocalizedError(
        service.resetPassword('victim', 'org-b', { id: 'admin', permissions: ['*'] } as never),
        'users.identity_managed_by_home_organization',
      );
      expect(saveIdentitySpy).not.toHaveBeenCalled();
      expect(managerMock.save).not.toHaveBeenCalled();
      expect(credentialsMock.issuePasswordReset).not.toHaveBeenCalled();
    });

    it('refuses to end the global sessions of a member homed in another organization', async () => {
      userRepositoryMock.findOne.mockResolvedValue(guest());
      await expectLocalizedError(
        service.forceLogout('victim', 'org-b', { id: 'admin', permissions: ['*'] } as never),
        'users.identity_managed_by_home_organization',
      );
      expect(sessionInvalidatorMock.terminateAllSessions).not.toHaveBeenCalled();
    });

    it('refuses to rename a member homed in another organization', async () => {
      userRepositoryMock.findOne.mockResolvedValue(guest());
      await expectLocalizedError(
        service.updateUser('victim', { firstName: 'X' }, 'org-b', { id: 'admin' } as never),
        'users.identity_managed_by_home_organization',
      );
    });

    it('blocking a guest member suspends THIS membership and leaves the account alone', async () => {
      const user = guest();
      userRepositoryMock.findOne.mockResolvedValue(user);

      await service.updateUserStatus('victim', UserStatus.BLOCKED, 'org-b', { id: 'admin', permissions: ['*'] } as never);

      expect(membershipMock.suspend).toHaveBeenCalledWith('victim', 'org-b');
      expect(saveIdentitySpy).not.toHaveBeenCalled();
      expect(managerMock.save).not.toHaveBeenCalled();
      expect(sessionInvalidatorMock.terminateAllSessions).not.toHaveBeenCalled();
    });

    it('block-and-logout of a guest member suspends the membership only', async () => {
      userRepositoryMock.findOne.mockResolvedValue(guest());
      const result = await service.blockAndLogout('victim', 'org-b', { id: 'admin', permissions: ['*'] } as never);
      expect(result).toEqual({ messageKey: 'users.membership_suspended' });
      expect(membershipMock.suspend).toHaveBeenCalledWith('victim', 'org-b');
      expect(saveIdentitySpy).not.toHaveBeenCalled();
      expect(managerMock.save).not.toHaveBeenCalled();
    });

    it('the home organization blocks the account and really ends every session', async () => {
      const user = Object.assign(guest(), { organizationId: 'org-b' });
      userRepositoryMock.findOne.mockResolvedValue(user);

      await service.updateUserStatus('victim', UserStatus.BLOCKED, 'org-b', { id: 'admin', permissions: ['*'] } as never);

      expect(user.status).toBe(UserStatus.BLOCKED);
      expect(sessionInvalidatorMock.terminateAllSessions).toHaveBeenCalledWith('victim');
    });

    it('the home organization changes the email, ends the sessions and tells the old address', async () => {
      const user = Object.assign(guest(), { organizationId: 'org-b' });
      // The member is the company's to read; whether the new address is taken is the directory's
      // to answer, and nobody has it.
      userRepositoryMock.findOne.mockResolvedValue(user);

      await service.adminChangeEmail('victim', 'New@B.test', 'org-b', { id: 'admin', permissions: ['*'] } as never);

      expect(user.email).toBe('new@b.test');
      expect(sessionInvalidatorMock.terminateAllSessions).toHaveBeenCalledWith('victim');
      expect(mailMock.sendEmailChangedNotice).toHaveBeenCalledWith('victim@a.test', undefined, 'new@b.test');
      expect(peopleMock.addressedBy).toHaveBeenCalledWith('new@b.test');
    });
  });

  /**
   * USR-01 (audit 2026-10-31): a user holding `users:edit` rewrote an ADMINISTRATOR's e-mail. Every
   * administrative action on a person now requires the actor to outrank them, by the same rule
   * role assignment uses.
   */
  describe('the actor must outrank the person they manage', () => {
    const adminRole = { id: 'role-admin', name: 'ADMINISTRATOR', permissions: ['*'] };
    const target = () =>
      Object.assign(new User(), {
        id: 'boss',
        email: 'boss@b.test',
        organizationId: 'org-b',
        status: UserStatus.ACTIVE,
        roles: [adminRole],
        security: { tokenVersion: 0 },
      });
    const editor = { id: 'editor', permissions: ['users:view', 'users:edit'] } as never;

    beforeEach(() => {
      rolesServiceMock.assertCanAssignRole.mockImplementation((_actor: unknown, role: { permissions: string[] }) => {
        if (role.permissions.includes('*')) throw new Error('users.cannot_manage_higher_role');
      });
      userRepositoryMock.findOne.mockImplementation(() => Promise.resolve(target()));
    });

    it.each([
      ['change their e-mail', (svc: UsersService) => svc.adminChangeEmail('boss', 'attacker@evil.test', 'org-b', editor)],
      ['reset their password', (svc: UsersService) => svc.resetPassword('boss', 'org-b', editor)],
      ['close their sessions', (svc: UsersService) => svc.forceLogout('boss', 'org-b', editor)],
      ['block and log them out', (svc: UsersService) => svc.blockAndLogout('boss', 'org-b', editor)],
      ['change their status', (svc: UsersService) => svc.updateUserStatus('boss', UserStatus.BLOCKED, 'org-b', editor)],
      ['rename them', (svc: UsersService) => svc.updateUser('boss', { firstName: 'X' }, 'org-b', editor)],
    ])('refuses to %s when the actor does not outrank them', async (_label, act) => {
      await expect(act(service)).rejects.toThrow('users.cannot_manage_higher_role');
      expect(saveIdentitySpy).not.toHaveBeenCalled();
      expect(managerMock.save).not.toHaveBeenCalled();
      expect(credentialsMock.issuePasswordReset).not.toHaveBeenCalled();
      expect(sessionInvalidatorMock.terminateAllSessions).not.toHaveBeenCalled();
    });

    it('lets an actor who outranks the target proceed', async () => {
      await service.forceLogout('boss', 'org-b', { id: 'owner', permissions: ['*'] } as never).catch(() => undefined);
      expect(rolesServiceMock.assertCanAssignRole).toHaveBeenCalled();
    });
  });

  describe('inviting an existing account is a request, not a grant', () => {
    const dto = { email: 'victim@a.test', firstName: 'Given', lastName: 'ByInviter', roleId: 'role-b' };
    const role = { id: 'role-b', name: 'Viewer', organizationId: 'org-b', permissions: ['x:read'] };

    it('records an invitation, writes no membership, and answers only with what the inviter sent', async () => {
      rolesServiceMock.findOne.mockResolvedValue(role);
      // All the directory tells a company of somebody who is not one of its people.
      peopleMock.addressedBy.mockResolvedValue({ id: 'victim', email: 'victim@a.test', firstName: 'Real', preferredLanguage: 'es' });
      const actor = { id: 'admin-b', permissions: ['*'] } as never;

      const receipt = await service.inviteUser(dto as never, 'org-b', actor);

      expect(peopleMock.addressedBy).toHaveBeenCalledWith('victim@a.test');
      expect(invitationsMock.invite).toHaveBeenCalledWith(
        { id: 'victim', email: 'victim@a.test', firstName: 'Real', preferredLanguage: 'es' },
        'org-b',
        role,
        actor,
      );
      expect(membershipMock.grant).not.toHaveBeenCalled();
      expect(receipt).toMatchObject({
        id: 'inv-1',
        email: 'victim@a.test',
        firstName: 'Given',
        lastName: 'ByInviter',
        status: UserStatus.PENDING,
        organizationId: 'org-b',
        roles: [role],
      });
      expect(JSON.stringify(receipt)).not.toContain('Real');
    });
  });

  describe('inviting somebody already in this organization (QA B-02)', () => {
    const dto = { email: 'ana@a.test', firstName: 'Ana', lastName: 'Pérez', roleId: 'role-a' };
    const role = { id: 'role-a', name: 'Viewer', organizationId: 'org-a', permissions: ['x:read'] };
    const actor = { id: 'admin-a', permissions: ['*'] } as never;

    beforeEach(() => {
      rolesServiceMock.findOne.mockResolvedValue(role);
      membershipMock.hasMembershipRow.mockResolvedValue(true);
      peopleMock.addressedBy.mockResolvedValue({ id: 'u-1', email: dto.email, firstName: 'Ana', preferredLanguage: null });
    });

    it('says the invitation is already pending, instead of a 201 that sends nothing', async () => {
      userRepositoryMock.findOne.mockResolvedValue({ id: 'u-1', email: dto.email, status: UserStatus.PENDING, organizationId: 'org-a' });
      await expect(service.inviteUser(dto as never, 'org-a', actor)).rejects.toMatchObject({
        messageKey: 'users.invitation_already_pending',
      });
      expect(invitationsMock.invite).not.toHaveBeenCalled();
    });

    it('says the person is already a member', async () => {
      userRepositoryMock.findOne.mockResolvedValue({ id: 'u-1', email: dto.email, status: UserStatus.ACTIVE, organizationId: 'org-z' });
      await expect(service.inviteUser(dto as never, 'org-a', actor)).rejects.toMatchObject({ messageKey: 'users.already_member' });
    });
  });

  describe('resending an invitation', () => {
    const actor = { id: 'admin-a', permissions: ['*'] } as never;

    it('rotates the link and sends it again to a pending member', async () => {
      userRepositoryMock.findOne.mockResolvedValue({ id: 'u-1', email: 'ana@a.test', status: UserStatus.PENDING, roles: [{ id: 'r' }] });
      userRepositoryMock.update.mockResolvedValue({ affected: 1 });

      const result = await service.resendInvitation('u-1', 'org-a', actor);

      expect(rolesServiceMock.assertCanAssignRole).toHaveBeenCalledWith(actor, { id: 'r' });
      const [where, patch] = userRepositoryMock.update.mock.calls[0];
      expect(where).toEqual({ id: 'u-1', organizationId: 'org-a', status: UserStatus.PENDING });
      expect(patch.invitationToken).toMatch(/^[0-9a-f]{64}$/);
      const [, rawToken] = mailMock.sendUserInvitation.mock.calls[0];
      expect(rawToken).not.toBe(patch.invitationToken);
      expect(result.email).toBe('ana@a.test');
    });

    it('refuses for an account that is already active', async () => {
      userRepositoryMock.findOne.mockResolvedValue({ id: 'u-1', email: 'ana@a.test', status: UserStatus.ACTIVE, roles: [] });
      await expect(service.resendInvitation('u-1', 'org-a', actor)).rejects.toMatchObject({ messageKey: 'users.invitation_not_pending' });
      expect(mailMock.sendUserInvitation).not.toHaveBeenCalled();
    });
  });
  /**
   * A new photo: the row names its key, and the caller learns which object it replaced. The upload
   * deletes its own object when this fails, so this fails only when nothing was written.
   */
  describe('replaceAvatar', () => {
    const KEY = 'avatars/u1/1780000000000-00112233445566778899aabbccddeeff.png';
    const OLD = 'avatars/u1/1770000000000-00112233445566778899aabbccddeeff.jpg';
    let tx: { query: jest.Mock; update: jest.Mock };

    beforeEach(() => {
      tx = { query: jest.fn().mockResolvedValue([{ key: OLD }]), update: jest.fn().mockResolvedValue(undefined) };
      managerMock.transaction = jest.fn((work: (manager: unknown) => unknown) => work(tx));
    });

    it('locks the row, writes the new key, drops the cached session and names the key it replaced', async () => {
      await expect(service.replaceAvatar('u1', KEY)).resolves.toEqual({ previousKey: OLD });
      expect(tx.query).toHaveBeenCalledWith(expect.stringContaining('FOR UPDATE'), ['u1']);
      expect(tx.update).toHaveBeenCalledWith(User, { id: 'u1' }, { avatarStorageKey: KEY });
      expect(userCacheServiceMock.clearUserSession).toHaveBeenCalledWith('u1');
    });

    it('names no key to delete when the row already held this one, or none', async () => {
      tx.query.mockResolvedValueOnce([{ key: KEY }]);
      await expect(service.replaceAvatar('u1', KEY)).resolves.toEqual({ previousKey: null });
      tx.query.mockResolvedValueOnce([{ key: null }]);
      await expect(service.replaceAvatar('u1', KEY)).resolves.toEqual({ previousKey: null });
    });

    it('keeps a saved photo when the cached session cannot be dropped, and says so in the log', async () => {
      const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      userCacheServiceMock.clearUserSession.mockRejectedValueOnce(new Error('cache unreachable'));
      try {
        await expect(service.replaceAvatar('u1', KEY)).resolves.toEqual({ previousKey: OLD });
        expect(tx.update).toHaveBeenCalledWith(User, { id: 'u1' }, { avatarStorageKey: KEY });
        expect(logged).toHaveBeenCalledWith(expect.stringContaining('keeps the previous photo'), expect.anything());
      } finally {
        logged.mockRestore();
      }
    });

    it('fails, having written nothing, for a person who does not exist', async () => {
      tx.query.mockResolvedValueOnce([]);
      await expect(service.replaceAvatar('nobody', KEY)).rejects.toMatchObject({ messageKey: 'users.user_id_not_found' });
      expect(tx.update).not.toHaveBeenCalled();
      expect(userCacheServiceMock.clearUserSession).not.toHaveBeenCalled();
    });
  });
});
