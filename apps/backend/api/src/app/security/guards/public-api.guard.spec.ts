import { Controller, ExecutionContext, Get } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Public } from '../decorators/public.decorator';
import { PublicApiRoute } from '../decorators/public-api.decorator';
import { ApiKeyAuthenticator } from '../ports/api-key-authenticator.port';
import { AuthenticatedUser } from '../principal';
import { PublicApiGuard } from './public-api.guard';

/**
 * Two credentials, two sets of routes, and neither opens the other's (audit 2026-12-18, R-16).
 */
@Controller()
class Routes {
  @Get()
  @PublicApiRoute()
  open() {
    return null;
  }

  @Get()
  internal() {
    return null;
  }

  @Get()
  @Public()
  anyone() {
    return null;
  }
}

const KEY = 'vtxk_whatever';
const keyed = { id: 'u1', organizationId: 'o1', permissions: ['invoices:view'], apiKey: { id: 'k1', name: 'Tienda' } } as unknown as AuthenticatedUser;

describe('PublicApiGuard', () => {
  const headers = new Map<string, string>();
  const authenticate = jest.fn();
  const guard = new PublicApiGuard(new Reflector(), { authenticate } as ApiKeyAuthenticator);

  const contextOf = (handler: 'open' | 'internal' | 'anyone', request: Record<string, unknown>): ExecutionContext =>
    ({
      getType: () => 'http',
      getHandler: () => Routes.prototype[handler],
      getClass: () => Routes,
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => ({ header: (name: string, value: string) => headers.set(name, value) }),
      }),
    }) as unknown as ExecutionContext;

  beforeEach(() => {
    headers.clear();
    authenticate.mockReset();
  });

  it('lets a working key into the public API as the principal it stands for', async () => {
    authenticate.mockResolvedValue(keyed);
    const request: Record<string, unknown> = { ip: '203.0.113.9', headers: { authorization: `Bearer ${KEY}` } };
    await expect(guard.canActivate(contextOf('open', request))).resolves.toBe(true);
    expect(authenticate).toHaveBeenCalledWith(KEY, '203.0.113.9');
    expect(request['user']).toBe(keyed);
  });

  it.each([
    ['nothing', {}, 'Bearer'],
    ['a session token', { authorization: 'Bearer eyJhbGciOi.a.b' }, 'Bearer'],
    ['a key in another scheme', { authorization: `Basic ${KEY}` }, 'Bearer'],
    ['a key that does not work', { authorization: `Bearer ${KEY}` }, 'Bearer error="invalid_token"'],
  ])('answers 401 and how to authenticate when the public API is sent %s', async (_what, sent, challenge) => {
    authenticate.mockResolvedValue(null);
    await expect(guard.canActivate(contextOf('open', { headers: sent }))).rejects.toMatchObject({ status: 401 });
    expect(headers.get('www-authenticate')).toBe(challenge);
  });

  it('refuses a key on every other route, working or not, without looking it up', async () => {
    authenticate.mockResolvedValue(keyed);
    await expect(guard.canActivate(contextOf('internal', { headers: { authorization: `Bearer ${KEY}` } }))).rejects.toMatchObject({ status: 403 });
    expect(authenticate).not.toHaveBeenCalled();
  });

  it('minds no key where anyone may enter: the contract is read with the same client that uses it', async () => {
    await expect(guard.canActivate(contextOf('anyone', { headers: { authorization: `Bearer ${KEY}` } }))).resolves.toBe(true);
    expect(authenticate).not.toHaveBeenCalled();
  });

  it('leaves the other routes to the session, whatever else their header carries', async () => {
    const request: Record<string, unknown> = { headers: { authorization: 'Bearer eyJhbGciOi.a.b' } };
    await expect(guard.canActivate(contextOf('internal', request))).resolves.toBe(true);
    expect(request['user']).toBeUndefined();
  });
});
