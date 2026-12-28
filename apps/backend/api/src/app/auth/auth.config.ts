import { processEnvironment, type Environment } from '../config/environment';

const setting: Environment['get'] = ((name: never) => processEnvironment().get(name)) as Environment['get'];

/**
 * What signing in runs on, under the names Identity uses, and what follows from it.
 *
 * No value lives here: each variable, with its default and what it is for, is declared in
 * `config/variables/sign-in.variables.ts`. Every lifetime is a number of MILLISECONDS, converted
 * once; a token states its own in seconds (`tokenLifetime`), as does a cookie (`CookieService`).
 */
export const AuthConfig = {
  // Tokens, and the cookies that carry them.
  get ACCESS_TOKEN_LIFETIME() { return setting('JWT_ACCESS_EXPIRATION'); },
  get REFRESH_LIFETIME() { return setting('JWT_REFRESH_EXPIRATION'); },
  get REFRESH_LIFETIME_REMEMBERED() { return setting('JWT_REFRESH_REMEMBER_ME_EXPIRATION'); },
  get PASSWORD_RESET_LIFETIME() { return setting('JWT_RESET_PASSWORD_EXPIRATION'); },
  get STEP_UP_LIFETIME() { return setting('JWT_STEP_UP_EXPIRATION'); },
  /** Of an impersonated session. Short by design: elevated access to somebody else's account ends on its own. */
  get IMPERSONATION_LIFETIME() { return setting('AUTH_IMPERSONATION_DURATION'); },

  /**
   * The CSRF cookie outlives the access token: `POST /auth/refresh` is protected by it, so one that
   * ended with the access token made every renewal fail and no session could outlive fifteen
   * minutes. It lasts as long as the longest renewal.
   */
  get CSRF_COOKIE_LIFETIME() { return AuthConfig.REFRESH_LIFETIME_REMEMBERED; },
  /**
   * How long a revoked session stays on the denylist: as long as an access token already issued can
   * remain valid, and a minute more for clocks that disagree between replicas.
   */
  get SESSION_DENYLIST_TTL() { return AuthConfig.ACCESS_TOKEN_LIFETIME + 60_000; },

  // Secrets with a use of their own (NIST SP 800-57 §5.2): one that leaks opens one door.
  get JWT_PREVERIFY_SECRET() { return setting('JWT_PREVERIFY_SECRET'); },
  get JWT_STEP_UP_SECRET() { return setting('JWT_STEP_UP_SECRET'); },
  get CSRF_SECRET() { return setting('CSRF_SECRET'); },

  // Sessions.
  get CACHE_TTL() { return setting('AUTH_CACHE_TTL'); },
  get CACHE_RETRY_DELAY() { return setting('AUTH_CACHE_RETRY_DELAY'); },
  get REFRESH_GRACE_PERIOD() { return setting('AUTH_REFRESH_GRACE_PERIOD'); },
  /**
   * The bounds of a session, by the device it is on.
   *
   *  - Remembered (a personal, trusted device): it survives the browser closing and ends after
   *    `SESSION_ABSOLUTE_MAX` whatever its use, counted from when it was FIRST opened, so that a
   *    renewal cannot extend it (OWASP ASVS 3.3.2, NIST SP 800-63B §7.2), or after
   *    `SESSION_IDLE_TIMEOUT` without being presented.
   *  - Not remembered (a shared or public one): its cookies end with the browser, the client signs
   *    out after `SESSION_CLIENT_IDLE_TIMEOUT` without activity, and the server ends it after
   *    `SESSION_IDLE_TIMEOUT_STANDARD` without a renewal, which catches the tab that was closed or
   *    the laptop that went to sleep before the client could. It lasts a working day at most.
   */
  get SESSION_ABSOLUTE_MAX() { return setting('AUTH_SESSION_ABSOLUTE_MAX'); },
  get SESSION_IDLE_TIMEOUT() { return setting('AUTH_SESSION_IDLE_TIMEOUT'); },
  get SESSION_ABSOLUTE_MAX_STANDARD() { return setting('AUTH_SESSION_ABSOLUTE_MAX_STANDARD'); },
  get SESSION_IDLE_TIMEOUT_STANDARD() { return setting('AUTH_SESSION_IDLE_TIMEOUT_STANDARD'); },
  get SESSION_CLIENT_IDLE_TIMEOUT() { return setting('AUTH_SESSION_CLIENT_IDLE_TIMEOUT'); },
  /**
   * From when a refresh-token row must carry its hash. A row without one is older than hashing;
   * left without an end, a future write that forgot the column would switch the check off.
   */
  get TOKEN_HASH_REQUIRED_AFTER() { return new Date(setting('AUTH_TOKEN_HASH_REQUIRED_AFTER')); },
  /** Of a sign-up that went to pay: its row and the cookie that ties it to its browser end together. */
  get PENDING_REGISTRATION_TTL() { return setting('AUTH_PENDING_REGISTRATION_TTL'); },

  // Attempts and lockout.
  get THROTTLE_LIMIT() { return setting('AUTH_THROTTLE_LIMIT'); },
  get THROTTLE_TTL() { return setting('AUTH_THROTTLE_TTL'); },
  get MAX_FAILED_ATTEMPTS() { return setting('AUTH_MAX_FAILED_ATTEMPTS'); },
  get LOCKOUT_DURATION() { return setting('AUTH_LOCKOUT_DURATION'); },

  // Passwords and codes.
  get DUMMY_PASSWORD_HASH() { return setting('AUTH_DUMMY_PASSWORD_HASH'); },
  get SIMULATED_DELAY_MS() { return setting('AUTH_SIMULATED_DELAY_MS'); },
  get PASSWORD_BREACH_CHECK_ENABLED() { return setting('AUTH_PASSWORD_BREACH_CHECK'); },
  get PASSWORD_BREACH_API_TIMEOUT_MS() { return setting('AUTH_PASSWORD_BREACH_TIMEOUT_MS'); },
  get ARGON2_MEMORY_COST() { return setting('AUTH_ARGON2_MEMORY_COST'); },
  get ARGON2_TIME_COST() { return setting('AUTH_ARGON2_TIME_COST'); },
  get ARGON2_PARALLELISM() { return setting('AUTH_ARGON2_PARALLELISM'); },
  get MFA_CODE_EXPIRATION() { return setting('AUTH_MFA_CODE_EXPIRATION'); },
  get TOTP_WINDOW() { return setting('AUTH_TOTP_WINDOW'); },
  get TOTP_STEP_SECONDS() { return setting('AUTH_TOTP_STEP_SECONDS'); },

  // Impossible travel.
  get IMPOSSIBLE_TRAVEL_MAX_SPEED() { return setting('AUTH_IMPOSSIBLE_TRAVEL_MAX_SPEED'); },
  get IMPOSSIBLE_TRAVEL_MIN_DISTANCE() { return setting('AUTH_IMPOSSIBLE_TRAVEL_MIN_DISTANCE'); },
};

/**
 * A lifetime as a token states it: whole seconds. Given a bare number, `jsonwebtoken` takes it for
 * seconds, so milliseconds passed as they are would make a fifteen-minute token last ten days.
 */
export const tokenLifetime = (milliseconds: number): number => Math.max(1, Math.floor(milliseconds / 1000));
