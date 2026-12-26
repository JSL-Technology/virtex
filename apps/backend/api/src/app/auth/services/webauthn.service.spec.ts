jest.mock('@simplewebauthn/server', () => ({
  generateRegistrationOptions: jest.fn(),
  verifyRegistrationResponse: jest.fn(),
  generateAuthenticationOptions: jest.fn(),
  verifyAuthenticationResponse: jest.fn(),
}));

import { verifyAuthenticationResponse } from '@simplewebauthn/server';
import { WebAuthnService } from './webauthn.service';
import { UserStatus } from '../../users/entities/user.entity/user.entity';

/**
 * The unit of work, as far as this service uses it: the sign-in's bounded lookup, and the person's
 * unit of work, which here only runs the work. That the policies hold is proven in PostgreSQL
 * (`passkey-row-security.integration.spec.ts`).
 */
const unitOfWork = (signInRows: unknown[] = []) => ({
  query: jest.fn().mockResolvedValue(signInRows),
  asPerson: jest.fn(async (_userId: string, work: () => Promise<unknown>) => work()),
  withinPerson: jest.fn(async (_userId: string, work: () => Promise<unknown>) => work()),
});

/**
 * A passkey sign-in must build the SAME principal as the password sign-in — tenant (`organization`)
 * and the accessible-`organizations` list included. Loading the user with a bare
 * `findOne({ relations: ['roles','security'] })` left those empty, so the client had no tenant
 * context and denied access to every screen («No tienes los permisos necesarios»). The user must be
 * loaded through `UsersService.findUserByIdForAuth`, which enriches both.
 */
describe('WebAuthnService.verifyAuthentication', () => {
  it('resolves the sign-in user via findUserByIdForAuth (tenant + organizations)', async () => {
    const activeUser = {
      id: 'u1',
      status: UserStatus.ACTIVE,
      roles: [{ name: 'ADMINISTRATOR', organizationId: 'org1', permissions: ['*'] }],
      organizationId: 'org1',
      organization: { id: 'org1', slug: 'acme' },
      organizations: [{ id: 'org1', slug: 'acme' }],
    };

    const passkeyRepository = { update: jest.fn().mockResolvedValue({ affected: 1 }) };
    const db = unitOfWork([
      { id: 'p1', user_id: 'u1', credential_id: 'cred-1', public_key: Buffer.from('key').toString('base64'), counter: 0, transports: null },
    ]);
    const usersService = { findUserByIdForAuth: jest.fn().mockResolvedValue(activeUser) };
    const cacheManager = {
      get: jest.fn().mockResolvedValue({ challenge: 'stored-challenge' }),
      set: jest.fn(),
      del: jest.fn().mockResolvedValue(undefined),
    };
    const configService = { get: jest.fn().mockReturnValue(undefined) };

    (verifyAuthenticationResponse as jest.Mock).mockResolvedValue({
      verified: true,
      authenticationInfo: { newCounter: 1 },
    });

    const service = new WebAuthnService(
      passkeyRepository as never,
      usersService as never,
      configService as never,
      cacheManager as never,
      db as never,
    );

    const result = await service.verifyAuthentication({ challengeId: 'cid', credential: { id: 'cred-1' } });

    expect(db.query).toHaveBeenCalledWith('SELECT * FROM passkey_for_sign_in($1)', ['cred-1']);
    expect(db.asPerson).toHaveBeenCalledWith('u1', expect.any(Function));
    expect(usersService.findUserByIdForAuth).toHaveBeenCalledWith('u1');
    expect(passkeyRepository.update).toHaveBeenCalledWith(
      { id: 'p1', userId: 'u1' },
      expect.objectContaining({ counter: 1, backedUp: false, lastUsedAt: expect.any(Date) }),
    );
    expect(result.user).toBe(activeUser);
    expect(result.user.organizations).toHaveLength(1);
  });

  it('refuses a credential id that names two passkeys instead of choosing one', async () => {
    (verifyAuthenticationResponse as jest.Mock).mockClear();
    const row = { id: 'p1', user_id: 'u1', credential_id: 'cred-1', public_key: 'a2V5', counter: 0, transports: null };
    const db = unitOfWork([row, { ...row, id: 'p2', user_id: 'u2' }]);
    const service = new WebAuthnService(
      { update: jest.fn() } as never,
      { findUserByIdForAuth: jest.fn() } as never,
      { get: jest.fn().mockReturnValue(undefined) } as never,
      { get: jest.fn().mockResolvedValue({ challenge: 'stored-challenge' }) } as never,
      db as never,
    );

    await expect(service.verifyAuthentication({ challengeId: 'cid', credential: { id: 'cred-1' } })).rejects.toMatchObject({
      messageKey: 'auth.passkey_not_found',
    });
    expect(verifyAuthenticationResponse).not.toHaveBeenCalled();
    expect(db.asPerson).not.toHaveBeenCalled();
  });
});

describe('WebAuthnService · credential management', () => {
  const db = unitOfWork();
  const build = (passkeyRepository: Record<string, unknown>) =>
    new WebAuthnService(
      passkeyRepository as never,
      {} as never,
      { get: jest.fn().mockReturnValue(undefined) } as never,
      {} as never,
      db as never,
    );

  it('listCredentials returns only owner-readable fields, never key material', async () => {
    const row = {
      id: 'p1', name: 'iPhone', deviceType: 'multiDevice', backedUp: true, aaguid: 'aa',
      transports: ['internal'], lastUsedAt: new Date('2026-01-02T00:00:00Z'),
      createdAt: new Date('2026-01-01T00:00:00Z'), publicKey: 'SECRET', counter: 7,
    };
    const service = build({ find: jest.fn().mockResolvedValue([row]) });

    const [summary] = await service.listCredentials('u1');

    expect(summary).toEqual({
      id: 'p1', name: 'iPhone', deviceType: 'multiDevice', synced: true, aaguid: 'aa',
      transports: ['internal'], lastUsedAt: '2026-01-02T00:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z',
    });
    expect(summary).not.toHaveProperty('publicKey');
    expect(summary).not.toHaveProperty('counter');
  });

  it('renameCredential is scoped to the owner — a foreign id resolves to nothing and 404s', async () => {
    const findOne = jest.fn().mockResolvedValue(null);
    const service = build({ findOne, save: jest.fn() });

    await expect(service.renameCredential('u1', 'someone-elses-id', 'x')).rejects.toThrow();
    expect(findOne).toHaveBeenCalledWith({ where: { id: 'someone-elses-id', userId: 'u1' } });
  });

  it('deleteCredential scopes the delete to the owner and 404s when nothing matched', async () => {
    const del = jest.fn().mockResolvedValue({ affected: 0 });
    const service = build({ delete: del });

    await expect(service.deleteCredential('u1', 'foreign-id')).rejects.toThrow();
    expect(del).toHaveBeenCalledWith({ id: 'foreign-id', userId: 'u1' });
  });

  it('manages the credentials as their person', async () => {
    db.withinPerson.mockClear();
    const service = build({ find: jest.fn().mockResolvedValue([]), delete: jest.fn().mockResolvedValue({ affected: 1 }) });
    await service.listCredentials('u1');
    await service.deleteCredential('u1', 'p1');
    expect(db.withinPerson.mock.calls.map(([userId]) => userId)).toEqual(['u1', 'u1']);
  });
});
