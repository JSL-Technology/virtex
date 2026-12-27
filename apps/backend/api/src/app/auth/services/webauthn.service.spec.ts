jest.mock('@simplewebauthn/server', () => ({
  generateRegistrationOptions: jest.fn(),
  verifyRegistrationResponse: jest.fn(),
  generateAuthenticationOptions: jest.fn(),
  verifyAuthenticationResponse: jest.fn(),
}));

import { generateRegistrationOptions, verifyAuthenticationResponse } from '@simplewebauthn/server';
import { UserStatus } from '@virtex/shared/types';
import { WebAuthnService } from './webauthn.service';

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

    const passkeyRepository = {
      findOne: jest.fn().mockResolvedValue({
        credentialID: 'cred-1',
        userId: 'u1',
        publicKey: Buffer.from('key').toString('base64'),
        counter: 0,
        transports: [],
      }),
      save: jest.fn().mockResolvedValue(undefined),
    };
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
    );

    const result = await service.verifyAuthentication({ challengeId: 'cid', credential: { id: 'cred-1' } });

    expect(usersService.findUserByIdForAuth).toHaveBeenCalledWith('u1');
    expect(result.user).toBe(activeUser);
    expect(result.user.organizations).toHaveLength(1);
  });
});

describe('WebAuthnService.generateRegistrationOptions', () => {
  //  They were read and left in a variable: the same phone could be registered twice, and the person
  //  saw two passkeys without knowing which one to revoke (found by the compiler, FU-02).
  it('names the passkeys the account already has, so the device refuses a second one', async () => {
    (generateRegistrationOptions as jest.Mock).mockResolvedValue({ challenge: 'c' });
    const find = jest.fn().mockResolvedValue([{ id: 'p1', credentialID: 'cred-1', transports: ['internal'] }]);
    const service = new WebAuthnService(
      { find } as never,
      {} as never,
      { get: jest.fn().mockReturnValue(undefined) } as never,
      { set: jest.fn() } as never,
    );

    await service.generateRegistrationOptions({ id: 'u1', email: 'ana@example.test' } as never);

    expect(find).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'u1' } }));
    expect(generateRegistrationOptions).toHaveBeenCalledWith(
      expect.objectContaining({ excludeCredentials: [{ id: 'cred-1', transports: ['internal'] }] }),
    );
  });
});

describe('WebAuthnService · credential management', () => {
  const build = (passkeyRepository: Record<string, unknown>) =>
    new WebAuthnService(
      passkeyRepository as never,
      {} as never,
      { get: jest.fn().mockReturnValue(undefined) } as never,
      {} as never,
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
});
