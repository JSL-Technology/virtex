import { randomBytes } from 'crypto';
import { contentDigest } from './digests';

/**
 * What is kept of a token this server handed out: enough to recognise it when it comes back, and
 * nothing to use it with if the table leaks.
 *
 * Every one of these tokens is random and long, not something a person chose: there is nothing to
 * try one by one, so a fast digest is the right one. A slow, salted one would add nothing, and the
 * row could not be found by it.
 */
export function tokenDigest(token: string): string {
  return contentDigest(token);
}

/** A token to send to somebody —256 random bits, that fit in an address— and what is kept of it. */
export function newToken(): { token: string; digest: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, digest: tokenDigest(token) };
}

/** The S256 challenge of a verifier: BASE64URL(SHA256(verifier)) (RFC 7636). */
export function pkceChallenge(verifier: string): string {
  return Buffer.from(contentDigest(verifier), 'hex').toString('base64url');
}
