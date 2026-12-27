import { useEnvironment } from '../config/testing/use-environment';
import { AuthConfig, tokenLifetime } from './auth.config';

describe('AuthConfig', () => {
  const inProcess = useEnvironment();

  it('keeps the CSRF cookie alive longer than the access token, and as long as the longest renewal', () => {
    // `POST /auth/refresh` is protected by it, and the client only sends the header when it can read
    // the cookie: one that ended with the access token made «remember me» do nothing.
    for (const variables of [{}, { JWT_ACCESS_EXPIRATION: '2h', JWT_REFRESH_EXPIRATION: '1d', JWT_REFRESH_REMEMBER_ME_EXPIRATION: '3d' }]) {
      inProcess(variables);
      expect(AuthConfig.CSRF_COOKIE_LIFETIME).toBeGreaterThan(AuthConfig.ACCESS_TOKEN_LIFETIME);
      expect(AuthConfig.CSRF_COOKIE_LIFETIME).toBeGreaterThanOrEqual(AuthConfig.REFRESH_LIFETIME);
      expect(AuthConfig.CSRF_COOKIE_LIFETIME).toBeGreaterThanOrEqual(AuthConfig.REFRESH_LIFETIME_REMEMBERED);
    }
  });

  it('keeps the session denylist alive longer than an access token', () => {
    // An entry that ended before the token it revokes would let that token work again.
    inProcess({ JWT_ACCESS_EXPIRATION: '45m' });
    expect(AuthConfig.SESSION_DENYLIST_TTL).toBeGreaterThan(45 * 60_000);
  });
});

describe('tokenLifetime', () => {
  it('says in seconds what is kept in milliseconds: `jsonwebtoken` takes a bare number for seconds', () => {
    expect(tokenLifetime(15 * 60_000)).toBe(900);
    expect(tokenLifetime(90_500)).toBe(90);
    // Zero would be a token that never was; a fraction, one the library refuses.
    expect(tokenLifetime(400)).toBe(1);
  });
});
