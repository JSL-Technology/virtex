import type { AuthenticatedUser } from '../principal';

/** How every API key starts: what tells one from any other bearer token, here and in a leak scanner. */
export const API_KEY_PREFIX = 'vtxk_';

/**
 * Turns an API key into who the request acts as. Implemented by the integrations module, which owns
 * the keys; the guard that asks lives in the platform and knows neither the table nor the module.
 */
export abstract class ApiKeyAuthenticator {
  /** The principal the key stands for, or null when it is not a key that works: unknown, expired, revoked, or its owner is gone. */
  abstract authenticate(token: string, ipAddress: string | null): Promise<AuthenticatedUser | null>;
}
