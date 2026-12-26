import { createHash } from 'crypto';
import { OAuthError, parseScopes, pkceMatches, redirectUriAllowed, s256Challenge } from './mcp-oauth.service';

const verifier = 'v'.repeat(50);
const challenge = createHash('sha256').update(verifier).digest('base64url');

/**
 * The pure parts of the OAuth server. The flows (a code redeemed once, under a race; a spent refresh
 * token revoking its authorisation) are the database's and are proven on PostgreSQL, as the
 * application's role, in mcp-oauth-row-security.integration.spec.ts: an in-memory table here could
 * only simulate them.
 */
describe('the OAuth server for agents', () => {
  it('accepts only redirect addresses an agent can safely be sent to', () => {
    expect(redirectUriAllowed('https://claude.ai/api/mcp/auth_callback')).toBe(true);
    expect(redirectUriAllowed('http://127.0.0.1:33418/callback')).toBe(true);
    expect(redirectUriAllowed('cursor://anysphere.cursor-retrieval/oauth')).toBe(true);
    expect(redirectUriAllowed('http://evil.com/cb')).toBe(false);
    expect(redirectUriAllowed('javascript:alert(1)')).toBe(false);
    expect(redirectUriAllowed('https://a.com/cb#frag')).toBe(false);
  });

  it('checks PKCE with S256 only, and known scopes', () => {
    expect(pkceMatches(verifier, challenge)).toBe(true);
    expect(pkceMatches('w'.repeat(50), challenge)).toBe(false);
    // What the redemption compares: the challenge a verifier answers, and none for a non-verifier.
    expect(s256Challenge(verifier)).toBe(challenge);
    expect(s256Challenge('short')).toBeNull();
    expect(s256Challenge('v'.repeat(129))).toBeNull();
    expect(parseScopes(undefined)).toEqual(['erp:read']);
    expect(() => parseScopes('erp:read admin')).toThrow(OAuthError);
  });
});
