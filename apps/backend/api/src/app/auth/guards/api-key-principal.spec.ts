import { Controller, ExecutionContext, Get } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PublicApiRoute } from '../../security/decorators/public-api.decorator';
import { AuthenticatedUser } from '../../security/principal';
import { PrincipalThrottlerGuard } from '../../shared/rate-limit/principal-throttler.guard';
import { ActiveCompanyResolver } from '../../shared/tenancy/active-company';
import { ACTIVE_ORGANIZATION_HEADER, ActiveTenantGuard } from '../../shared/tenancy/active-tenant.guard';
import { CsrfGuard } from './csrf.guard';
import { JwtAuthGuard } from './jwt/jwt.guard';

/** What a principal that came with an API key meets in the guards written for sessions (audit R-16). */
@Controller()
class Routes {
  @Get()
  @PublicApiRoute()
  open() {
    return null;
  }
}

const KEYED = { id: 'u1', organizationId: 'o1', permissions: [], apiKey: { id: 'k1', name: 'Tienda' } } as unknown as AuthenticatedUser;
const SESSION = { ...KEYED, apiKey: undefined };

const contextOf = (request: Record<string, unknown>): ExecutionContext =>
  ({
    getType: () => 'http',
    getHandler: () => Routes.prototype.open,
    getClass: () => Routes,
    switchToHttp: () => ({ getRequest: () => ({ headers: {}, ...request }), getResponse: () => ({}) }),
  }) as unknown as ExecutionContext;

describe('a principal that came with an API key', () => {
  it('opens a public API route, which a session does not', async () => {
    const guard = new JwtAuthGuard(new Reflector());
    const attempt = async (user?: unknown) => guard.canActivate(contextOf({ user }));
    await expect(attempt(KEYED)).resolves.toBe(true);
    await expect(attempt(SESSION)).rejects.toMatchObject({ status: 401 });
    await expect(attempt()).rejects.toMatchObject({ status: 401 });
  });

  it('is asked for no CSRF token: its credential is not one a browser adds by itself', () => {
    const guard = new CsrfGuard({ validateCsrfToken: () => false } as never, new Reflector());
    expect(guard.canActivate(contextOf({ method: 'POST', user: KEYED }))).toBe(true);
    expect(() => guard.canActivate(contextOf({ method: 'POST', user: SESSION, cookies: {} }))).toThrow();
  });

  it('has a rate limit of its own, so it cannot lock out the person who issued it', async () => {
    const tracker = (user: unknown) =>
      (PrincipalThrottlerGuard.prototype as unknown as { getTracker(req: object): Promise<string> }).getTracker({ user });
    await expect(tracker(KEYED)).resolves.toBe('api-key:k1');
    await expect(tracker(SESSION)).resolves.toBe('user:u1:org:o1');
  });

  it('stays in its company, even when the person who issued it works in the one it names', async () => {
    const resolveForOrganization = jest.fn();
    const guard = new ActiveTenantGuard(new ActiveCompanyResolver({ findIdByRef: async () => 'o2' }, { resolveForOrganization }));
    await expect(guard.canActivate(contextOf({ user: KEYED, headers: { [ACTIVE_ORGANIZATION_HEADER]: 'otra' } }))).rejects.toMatchObject({ status: 403 });
    expect(resolveForOrganization).not.toHaveBeenCalled();
  });
});
