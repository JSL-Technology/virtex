import { Test } from '@nestjs/testing';
import { UnauthorizedException, InternalServerErrorException } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { CookieService } from './services/cookie.service';
import { OptionalJwtAuthGuard } from './guards/jwt/optional-jwt.guard';
import { AuthenticatedUser } from '../security/principal';

/**
 * The session bootstrap contract.
 *
 * `GET /auth/session` exists to make one thing impossible: a client that has to guess. Its
 * predecessor, `GET /auth/status`, was guarded like a protected resource, so it answered 401 to
 * anyone who was not signed in — which is not an error, it is the normal state of a login page.
 * The client could not tell that apart from an expired access token, so it followed every 401
 * with a refresh that, for a signed-out visitor, could only fail as well.
 *
 * These tests pin the properties that keep that from coming back: the endpoint always answers,
 * it says whether refreshing is worth attempting, and it never reports a dead session as
 * refreshable.
 */
describe('GET /auth/session — bootstrap', () => {
  const principal = { id: 'user-1', email: 'a@b.c' } as AuthenticatedUser;

  const authService = {
    status: jest.fn(),
    refreshAccessToken: jest.fn(),
    isRememberedSession: jest.fn().mockResolvedValue(false),
    endSessionByRefreshToken: jest.fn().mockResolvedValue(undefined),
  };
  const cookieService = {
    setCsrfCookie: jest.fn(),
    setAuthCookies: jest.fn(),
    clearAuthCookies: jest.fn(),
    hasSessionMarker: jest.fn().mockReturnValue(false),
  };

  let controller: AuthController;

  const request = (cookies: Record<string, string> = {}) => ({ cookies, headers: {} }) as never;
  /** A request from a window open in company `slug`: the client names it in every call. */
  const windowRequest = (slug: string, cookies: Record<string, string> = {}) =>
    ({ cookies, headers: { 'x-virtex-organization': slug } }) as never;
  const response = () => ({ cookie: jest.fn(), clearCookie: jest.fn() }) as never;

  beforeEach(async () => {
    jest.clearAllMocks();
    // Reset, not only cleared: an implementation left by one test must not decide the next.
    authService.status.mockReset();
    authService.refreshAccessToken.mockReset();
    cookieService.hasSessionMarker.mockReturnValue(false);

    const moduleRef = await Test.createTestingModule({ controllers: [AuthController] })
      .useMocker((token) => {
        if (token === AuthService) return authService;
        if (token === CookieService) return cookieService;
        return {};
      })
      .compile();

    controller = moduleRef.get(AuthController);
  });

  describe('with no session at all — the login page', () => {
    it('answers 200 rather than 401, and does not ask the client to refresh', async () => {
      const result = await controller.getSession(null, request(), response());

      expect(result).toEqual({ authenticated: false, user: null, refreshable: false, session: null });
      // Nothing to resolve, so the source of truth is never consulted.
      expect(authService.status).not.toHaveBeenCalled();
    });

    it('hands out an anonymous CSRF token, so a browser can never be locked out of refreshing', async () => {
      // This is the self-healing property. The token used to be minted only alongside a session,
      // so a browser holding a session cookie with no readable XSRF cookie — cleared cookies, a
      // rotated CSRF_SECRET — got 403 from POST /auth/refresh for the rest of that cookie's life.
      await controller.getSession(null, request(), response());

      expect(cookieService.setCsrfCookie).toHaveBeenCalledTimes(1);
      // Anonymous binding: no principal is passed.
      expect(cookieService.setCsrfCookie.mock.calls[0][1]).toBeUndefined();
    });
  });

  describe('with an expired access token but a live refresh token', () => {
    it('says so, so the client refreshes only when it can succeed', async () => {
      cookieService.hasSessionMarker.mockReturnValue(true);

      const result = await controller.getSession(null, request({ auth_session: '1' }), response());

      expect(result).toEqual({ authenticated: false, user: null, refreshable: true, session: null });
    });
  });

  describe('with a valid access token', () => {
    it('re-reads the principal from the source of truth', async () => {
      authService.status.mockResolvedValue({ user: { ...principal, firstName: 'Ada' } });

      const result = await controller.getSession(principal, request(), response());

      expect(authService.status).toHaveBeenCalledWith(principal, null);
      expect(result.authenticated).toBe(true);
      expect(result.user).toMatchObject({ id: 'user-1' });
    });

    it('describes the company the asking window names, not the token company', async () => {
      // A window open in another company learns here what it may offer there: its permissions,
      // plan, products and availability. Described for the token company, it offered what that
      // company lacks while the API — resolving the window's company on every request — refused.
      authService.status.mockResolvedValue({ user: { ...principal, organizationId: 'org-b' } });

      const result = await controller.getSession(principal, windowRequest('beta'), response());

      expect(authService.status).toHaveBeenCalledWith(principal, 'beta');
      expect(result.user).toMatchObject({ organizationId: 'org-b' });
    });

    it('never reports itself refreshable — the token presented is already valid', async () => {
      authService.status.mockResolvedValue({ user: principal });
      cookieService.hasSessionMarker.mockReturnValue(true);

      const result = await controller.getSession(principal, request({ auth_session: '1' }), response());

      expect(result.refreshable).toBe(false);
    });

    it('binds the reissued CSRF token to that principal', async () => {
      authService.status.mockResolvedValue({ user: principal });

      await controller.getSession(principal, request(), response());

      expect(cookieService.setCsrfCookie.mock.calls[0][1]).toBe('user-1');
    });
  });

  describe('when the token verifies but the principal may no longer sign in', () => {
    it('reports a clean signed-out state instead of failing', async () => {
      authService.status.mockRejectedValue(new UnauthorizedException('USER_INACTIVE'));

      const result = await controller.getSession(principal, request(), response());

      expect(result).toEqual({ authenticated: false, user: null, refreshable: false, session: null });
    });

    it('clears the cookies, so the next page load does not repeat the failure', async () => {
      authService.status.mockRejectedValue(new UnauthorizedException('USER_INACTIVE'));

      await controller.getSession(principal, request(), response());

      expect(cookieService.clearAuthCookies).toHaveBeenCalled();
    });

    it('still surfaces an infrastructure failure as an error', async () => {
      // "Signed out" must mean signed out. A database outage reported as a clean sign-out would
      // silently log everybody out and look, from the client, exactly like an ordinary visit.
      authService.status.mockRejectedValue(new InternalServerErrorException('db down'));

      await expect(controller.getSession(principal, request(), response())).rejects.toBeInstanceOf(
        InternalServerErrorException,
      );
      expect(cookieService.clearAuthCookies).not.toHaveBeenCalled();
    });
  });

  describe('POST /auth/refresh keeps the marker honest', () => {
    it('clears the cookies when the browser presents no refresh token', async () => {
      // Reaching this point means a marker cookie survived its refresh token. Left alone it would
      // report `refreshable: true` on every bootstrap until it expired, and every one of those
      // page loads would end in this same failure.
      await expect(
        controller.refresh(request(), response(), '127.0.0.1', 'jest'),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      expect(cookieService.clearAuthCookies).toHaveBeenCalled();
    });

    it('clears the cookies when the refresh token is rejected', async () => {
      authService.refreshAccessToken.mockRejectedValue(new UnauthorizedException('REVOKED'));

      await expect(
        controller.refresh(request({ refresh_token: 'stale' }), response(), '127.0.0.1', 'jest'),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      expect(cookieService.clearAuthCookies).toHaveBeenCalled();
    });

    it('carries "remember me" across the rotation', async () => {
      // The lifetime was re-derived correctly one layer down and then dropped here, so a
      // thirty-day session was re-issued into a seven-day cookie on its first rotation.
      authService.refreshAccessToken.mockResolvedValue({
        user: principal,
        accessToken: 'a',
        refreshToken: 'r',
        rememberMe: true,
      });
      authService.status.mockResolvedValue({ user: principal });

      await controller.refresh(request({ refresh_token: 'live' }), response(), '127.0.0.1', 'jest');

      expect(cookieService.setAuthCookies).toHaveBeenCalledWith(
        expect.anything(),
        'a',
        'r',
        expect.objectContaining({ rememberMe: true, userId: 'user-1' }),
      );
    });
  });

  describe('POST /auth/refresh answers for the company of the window that renews', () => {
    const rotated = { user: principal, accessToken: 'a', refreshToken: 'r', rememberMe: false };

    it('answers with the user of the window company, by the same rule as the bootstrap', async () => {
      // The client adopts what the renewal answers. Answered for the token company, a window open
      // in another company went back to the token company's permissions every fifteen minutes.
      authService.refreshAccessToken.mockResolvedValue(rotated);
      authService.status.mockResolvedValue({ user: { ...principal, organizationId: 'org-b' } });

      const result = await controller.refresh(windowRequest('beta', { refresh_token: 'live' }), response(), '127.0.0.1', 'jest');

      expect(authService.status).toHaveBeenCalledWith(principal, 'beta');
      expect(result.user).toMatchObject({ organizationId: 'org-b' });
      expect(cookieService.setAuthCookies).toHaveBeenCalled();
    });

    it('ends the session when the person may no longer sign in, handing out no credentials', async () => {
      authService.refreshAccessToken.mockResolvedValue(rotated);
      authService.status.mockRejectedValue(new UnauthorizedException('USER_INACTIVE'));

      await expect(
        controller.refresh(windowRequest('beta', { refresh_token: 'live' }), response(), '127.0.0.1', 'jest'),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      expect(cookieService.setAuthCookies).not.toHaveBeenCalled();
      expect(cookieService.clearAuthCookies).toHaveBeenCalled();
    });

    it('still renews when describing the window fails for another reason: the spent token cannot be presented again', async () => {
      // The rotation is committed. Failing here would cost the session: presenting the spent
      // refresh token again outside the grace window reads as reuse and revokes the family.
      authService.refreshAccessToken.mockResolvedValue(rotated);
      authService.status.mockRejectedValue(new InternalServerErrorException('cache down'));

      const result = await controller.refresh(windowRequest('beta', { refresh_token: 'live' }), response(), '127.0.0.1', 'jest');

      expect(result.user).toMatchObject({ id: 'user-1' });
      expect(cookieService.setAuthCookies).toHaveBeenCalledWith(expect.anything(), 'a', 'r', expect.anything());
      expect(cookieService.clearAuthCookies).not.toHaveBeenCalled();
    });
  });

  describe('the session policy the client is told to follow', () => {
    it('tells a remembered session it is persistent and not signed out for inactivity', async () => {
      authService.status.mockResolvedValue({ user: principal });
      authService.isRememberedSession.mockResolvedValue(true);

      const result = await controller.getSession({ ...principal, sessionId: 's1' } as never, request(), response());

      expect(result.session).toEqual({ persistent: true, inactivityTimeoutMs: null });
    });

    it('gives an ordinary session the inactivity timeout the server also enforces', async () => {
      authService.status.mockResolvedValue({ user: principal });
      authService.isRememberedSession.mockResolvedValue(false);

      const result = await controller.getSession({ ...principal, sessionId: 's1' } as never, request(), response());

      expect(result.session).toEqual({ persistent: false, inactivityTimeoutMs: expect.any(Number) });
    });
  });

  describe('POST /auth/refresh/revoke — signing out without a valid access token', () => {
    it('ends the session the refresh cookie belongs to and clears the cookies', async () => {
      const res = response();
      await controller.revokeBrowserSession(request({ refresh_token: 'rt' }), res);

      expect(authService.endSessionByRefreshToken).toHaveBeenCalledWith('rt');
      expect(cookieService.clearAuthCookies).toHaveBeenCalledWith(res);
    });

    it('still clears the cookies when there is nothing to revoke', async () => {
      const res = response();
      await controller.revokeBrowserSession(request(), res);

      expect(authService.endSessionByRefreshToken).toHaveBeenCalledWith(undefined);
      expect(cookieService.clearAuthCookies).toHaveBeenCalledWith(res);
    });
  });
});

describe('OptionalJwtAuthGuard', () => {
  it('reports the absence of a principal instead of rejecting the request', () => {
    const guard = new OptionalJwtAuthGuard();

    // Passport signals "no/invalid token" by calling back with `false`.
    expect(guard.handleRequest(null, false)).toBeNull();
    expect(() => guard.handleRequest(null, false)).not.toThrow();
  });

  it('passes a resolved principal straight through', () => {
    const guard = new OptionalJwtAuthGuard();
    const user = { id: 'user-1' };

    expect(guard.handleRequest(null, user)).toBe(user);
  });

  it('does not resurrect a request whose token failed verification', () => {
    // A tampered or expired token still yields "not authenticated" — the strategy has already
    // refused it, and this guard never sees a principal it did not verify.
    const guard = new OptionalJwtAuthGuard();

    expect(guard.handleRequest(new Error('invalid signature'), false)).toBeNull();
  });

});
