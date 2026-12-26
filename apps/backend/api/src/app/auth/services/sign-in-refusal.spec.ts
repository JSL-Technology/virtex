import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConflictError, UnauthorizedError } from '../../i18n/localized.exception';
import { SIGN_IN_REFUSAL_OF, signInRefusalOf } from './sign-in-refusal';

/** The files a federated sign-in goes through, from the provider's answer to the session. */
const FLOW = [
  '../auth-social.controller.ts',
  './enterprise-sso.service.ts',
  './oauth-state.service.ts',
  './oidc-provider.service.ts',
  './social-auth.service.ts',
];

/** Thrown in those files, but answered as an ordinary response: they never reach the sign-in screen. */
const ELSEWHERE = [
  'auth.invalid_registration_token',
  'auth.registration_token_invalid_has_expired',
  'auth.registration_token_not_found_cookie_required',
];

describe('why a sign-in with another account was refused', () => {
  const thrown = new Set(
    FLOW.flatMap((file) =>
      [...readFileSync(join(__dirname, file), 'utf8').matchAll(/new \w+Error\(\s*'(auth\.[a-z0-9_]+)'/g)].map((found) => found[1]),
    ),
  );

  it('has a reason decided for every refusal of the flow, and none left over', () => {
    expect([...thrown].filter((key) => !ELSEWHERE.includes(key)).sort()).toEqual(Object.keys(SIGN_IN_REFUSAL_OF).sort());
  });

  it.each([
    [new UnauthorizedError('auth.provider_has_not_verified_your_email'), 'email_not_verified'],
    [new UnauthorizedError('auth.user_inactive_or_blocked'), 'account_inactive'],
    [new ConflictError('auth.federated_identity_does_not_match_account'), 'other_identity'],
    [new UnauthorizedError('auth.identity_provider_refused', { reason: 'access_denied' }), 'cancelled'],
    [new UnauthorizedError('auth.identity_provider_refused', { reason: 'server_error' }), 'failed'],
    [new Error('connection reset'), 'failed'],
  ])('reads %p as «%s»', (error, reason) => {
    expect(signInRefusalOf(error)).toBe(reason);
  });
});
