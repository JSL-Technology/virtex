import { Test } from '@nestjs/testing';
import { UnauthorizedException } from '@nestjs/common';

import { AuthService } from './auth.service';
import { TokenService } from './services/token.service';
import { UsersService } from '../users/users.service';
import { ActiveCompanyResolver } from '../shared/tenancy/active-company';
import { OrganizationLookupPort, PrincipalResolverPort } from '../shared/tenancy/ports/active-tenant.ports';
import { AuthenticatedUser } from '../security/principal';

/**
 * The session as the asking window sees it (`AuthService.status`), with the real rule deciding.
 *
 * The client builds everything it offers from this answer — the menu, the guards, the tabs, the
 * unavailable-company page — so it has to describe the company of the window that asks. Two
 * windows of one session in two companies are two answers.
 */
describe('AuthService.status — the company of the asking window', () => {
  const ORG_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const ORG_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const companyA = { id: ORG_A, slug: 'alfa', legalName: 'QA- Alfa' };
  const companyB = { id: ORG_B, slug: 'beta', legalName: 'QA- Beta' };

  const inA = {
    id: 'user-1',
    email: 'ana@example.test',
    organizationId: ORG_A,
    organization: companyA,
    permissions: ['invoices:view'],
    roles: [],
  } as unknown as AuthenticatedUser;
  const inB = { ...inA, organizationId: ORG_B, organization: companyB, permissions: ['payroll:view'] } as unknown as AuthenticatedUser;

  const entity = { id: 'user-1', organization: companyA, organizations: [companyA, companyB] };

  const tokenService = {
    getFreshUserStatus: jest.fn(async (user: AuthenticatedUser) => ({ user })),
    buildSafeUser: jest.fn((user: typeof entity, organizationId: string) => ({
      id: user.id,
      organizationId,
      organization: user.organization,
      phone: '+1 809 555 0100',
    })),
  };
  const usersService = { findUserByIdForAuth: jest.fn(async () => entity) };
  const lookup = { findIdByRef: jest.fn() };
  const identity = { resolveForOrganization: jest.fn() };

  let service: AuthService;

  beforeEach(async () => {
    jest.clearAllMocks();
    lookup.findIdByRef.mockReset();
    identity.resolveForOrganization.mockReset();

    const moduleRef = await Test.createTestingModule({
      providers: [
        AuthService,
        ActiveCompanyResolver,
        { provide: TokenService, useValue: tokenService },
        { provide: UsersService, useValue: usersService },
        { provide: OrganizationLookupPort, useValue: lookup },
        { provide: PrincipalResolverPort, useValue: identity },
      ],
    })
      .useMocker(() => ({}))
      .compile();

    service = moduleRef.get(AuthService);
  });

  it('describes the token company when the window names none', async () => {
    const { user } = await service.status(inA);

    expect(user).toMatchObject({ organizationId: ORG_A, organization: companyA, permissions: ['invoices:view'] });
    expect(lookup.findIdByRef).not.toHaveBeenCalled();
  });

  it('describes the company the window names when the person belongs to it — its rights, not the token company’s', async () => {
    lookup.findIdByRef.mockResolvedValue(ORG_B);
    identity.resolveForOrganization.mockResolvedValue(inB);

    const { user } = await service.status(inA, 'beta');

    expect(identity.resolveForOrganization).toHaveBeenCalledWith(inA, ORG_B);
    expect(tokenService.buildSafeUser).toHaveBeenCalledWith(entity, ORG_B);
    expect(user).toMatchObject({
      organizationId: ORG_B,
      organization: companyB,
      permissions: ['payroll:view'],
      // The profile and the membership list still come from the person, whatever the company.
      phone: '+1 809 555 0100',
      organizations: [companyA, companyB],
    });
  });

  it('keeps the token company for a company that is not theirs, saying nothing about whether it exists', async () => {
    lookup.findIdByRef.mockResolvedValue(ORG_B);
    identity.resolveForOrganization.mockRejectedValue(new UnauthorizedException({ code: 'AUTH_INVALID_CREDENTIALS' }));
    const ajena = await service.status(inA, 'ajena');

    lookup.findIdByRef.mockResolvedValue(null);
    const inexistente = await service.status(inA, 'no-existe');

    expect(ajena.user).toMatchObject({ organizationId: ORG_A, organization: companyA });
    expect(inexistente.user).toEqual(ajena.user);
  });

  it('keeps an impersonation in the company it was authorized for', async () => {
    lookup.findIdByRef.mockResolvedValue(ORG_B);
    const impersonated = { ...inA, isImpersonating: true } as AuthenticatedUser;

    const { user } = await service.status(impersonated, 'beta');

    expect(identity.resolveForOrganization).not.toHaveBeenCalled();
    expect(user).toMatchObject({ organizationId: ORG_A, isImpersonating: true });
  });
});
