import { UnauthorizedException } from '@nestjs/common';

import { ActiveCompanyResolver, ACTIVE_ORGANIZATION_HEADER, requestedCompanyOf } from './active-company';
import { OrganizationLookupPort, PrincipalResolverPort } from './ports/active-tenant.ports';
import { AuthenticatedUser } from '../../security/principal';

/**
 * The one rule that decides which company a request acts in. The guard refuses with it, and the
 * session bootstrap and renewal describe the asking window with it, so every step is pinned here
 * once: what each of the three does with a refusal is tested where it is done.
 */
describe('ActiveCompanyResolver', () => {
  const ORG_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const ORG_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  const principal = (organizationId: string, extra: Partial<AuthenticatedUser> = {}): AuthenticatedUser =>
    ({ id: 'user-1', email: 'ana@example.test', organizationId, permissions: [], roles: [], ...extra }) as unknown as AuthenticatedUser;

  let lookup: jest.Mocked<OrganizationLookupPort>;
  let identity: jest.Mocked<PrincipalResolverPort>;
  let resolver: ActiveCompanyResolver;

  beforeEach(() => {
    lookup = { findIdByRef: jest.fn() } as unknown as jest.Mocked<OrganizationLookupPort>;
    identity = { resolveForOrganization: jest.fn() } as unknown as jest.Mocked<PrincipalResolverPort>;
    resolver = new ActiveCompanyResolver(lookup, identity);
  });

  describe('requestedCompanyOf', () => {
    it('reads the company the request names, trimmed', () => {
      expect(requestedCompanyOf({ [ACTIVE_ORGANIZATION_HEADER]: '  nortex  ' })).toBe('nortex');
      expect(requestedCompanyOf({ [ACTIVE_ORGANIZATION_HEADER]: ['nortex', 'otra'] })).toBe('nortex');
    });

    it('names none when the header is absent or blank', () => {
      expect(requestedCompanyOf(undefined)).toBeNull();
      expect(requestedCompanyOf({})).toBeNull();
      expect(requestedCompanyOf({ [ACTIVE_ORGANIZATION_HEADER]: '   ' })).toBeNull();
    });
  });

  it('acts in the token company when the request names none', async () => {
    await expect(resolver.decide(principal(ORG_A), null)).resolves.toEqual({ outcome: 'token' });
    expect(lookup.findIdByRef).not.toHaveBeenCalled();
  });

  it('validates the shape before asking: a malformed value never reaches the lookup', async () => {
    await expect(resolver.decide(principal(ORG_A), "x'; DROP TABLE organizations;--")).resolves.toEqual({
      outcome: 'denied',
      reason: 'unknown_company',
      requested: "x'; DROP TABLE organizations;--",
    });
    expect(lookup.findIdByRef).not.toHaveBeenCalled();
  });

  it('refuses a company that does not exist', async () => {
    lookup.findIdByRef.mockResolvedValue(null);
    await expect(resolver.decide(principal(ORG_A), 'no-existe')).resolves.toEqual({
      outcome: 'denied',
      reason: 'unknown_company',
      requested: 'no-existe',
    });
  });

  it('does not resolve again the company the token already acts in', async () => {
    lookup.findIdByRef.mockResolvedValue(ORG_A);
    await expect(resolver.decide(principal(ORG_A), 'nortex')).resolves.toEqual({ outcome: 'token' });
    expect(identity.resolveForOrganization).not.toHaveBeenCalled();
  });

  it('keeps an impersonation in the one company it was authorized for', async () => {
    lookup.findIdByRef.mockResolvedValue(ORG_B);
    await expect(resolver.decide(principal(ORG_A, { isImpersonating: true }), 'otra')).resolves.toEqual({
      outcome: 'denied',
      reason: 'impersonation',
      requested: 'otra',
    });
    expect(identity.resolveForOrganization).not.toHaveBeenCalled();
  });

  it('resolves the WHOLE principal for another company of the person', async () => {
    lookup.findIdByRef.mockResolvedValue(ORG_B);
    const inB = principal(ORG_B, { permissions: ['invoices:view'] });
    identity.resolveForOrganization.mockResolvedValue(inB);

    await expect(resolver.decide(principal(ORG_A), 'otra')).resolves.toEqual({ outcome: 'switched', principal: inB });
    expect(identity.resolveForOrganization).toHaveBeenCalledWith(expect.objectContaining({ organizationId: ORG_A }), ORG_B);
  });

  it('refuses a company the person does not belong to', async () => {
    lookup.findIdByRef.mockResolvedValue(ORG_B);
    identity.resolveForOrganization.mockRejectedValue(
      new UnauthorizedException({ code: 'AUTH_INVALID_CREDENTIALS', message: 'auth.invalid_credentials' }),
    );
    await expect(resolver.decide(principal(ORG_A), 'ajena')).resolves.toEqual({
      outcome: 'denied',
      reason: 'not_member',
      requested: 'ajena',
    });
  });

  it('lets any other failure speak for itself: it is about who asks, not about the company', async () => {
    lookup.findIdByRef.mockResolvedValue(ORG_B);
    identity.resolveForOrganization.mockRejectedValue(new UnauthorizedException({ code: 'AUTH_USER_BLOCKED' }));
    await expect(resolver.decide(principal(ORG_A), 'otra')).rejects.toBeInstanceOf(UnauthorizedException);
  });

  describe('principalFor — for the answers that describe the session', () => {
    it('is the principal of the named company when the person may act in it', async () => {
      lookup.findIdByRef.mockResolvedValue(ORG_B);
      const inB = principal(ORG_B);
      identity.resolveForOrganization.mockResolvedValue(inB);

      await expect(resolver.principalFor(principal(ORG_A), 'otra')).resolves.toBe(inB);
    });

    it('keeps the token company for one that does not exist and for one that is not theirs alike', async () => {
      const inA = principal(ORG_A);
      lookup.findIdByRef.mockResolvedValueOnce(null);
      await expect(resolver.principalFor(inA, 'no-existe')).resolves.toBe(inA);

      lookup.findIdByRef.mockResolvedValueOnce(ORG_B);
      identity.resolveForOrganization.mockRejectedValueOnce(new UnauthorizedException({ code: 'AUTH_INVALID_CREDENTIALS' }));
      await expect(resolver.principalFor(inA, 'ajena')).resolves.toBe(inA);
    });

    it('keeps an impersonation in its company', async () => {
      const impersonated = principal(ORG_A, { isImpersonating: true });
      lookup.findIdByRef.mockResolvedValue(ORG_B);
      await expect(resolver.principalFor(impersonated, 'otra')).resolves.toBe(impersonated);
    });
  });
});
