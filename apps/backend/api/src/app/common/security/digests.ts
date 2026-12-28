import { createHash, createHmac, timingSafeEqual } from 'crypto';

/** SHA-256 of a content, in hexadecimal: tells one file, document or text from another. */
export function contentDigest(...parts: ReadonlyArray<string | Uint8Array>): string {
  const digest = createHash('sha256');
  // codeql[js/insufficient-password-hash] Contents and random tokens, never a password: those go through Argon2id.
  for (const part of parts) digest.update(part);
  return digest.digest('hex');
}

/** HMAC-SHA256: a digest that only whoever has the key can make, and so can tell whether we made it. */
export function mac(key: string | Buffer, ...parts: ReadonlyArray<string | Uint8Array>): Buffer {
  const signed = createHmac('sha256', key);
  // codeql[js/insufficient-password-hash] Addresses, e-mails, tokens and messages under a key, never a password: those go through Argon2id.
  for (const part of parts) signed.update(part);
  return signed.digest();
}

/**
 * Whether what was presented is the secret, in a time that says nothing about how close it was.
 *
 * Both are digested first, so they compare at one length whatever was presented, and the length of
 * the secret does not show either. A secret that is not there matches nothing, not even nothing.
 */
export function sameSecret(presented: string | Uint8Array | null | undefined, secret: string | Uint8Array | null | undefined): boolean {
  if (!presented?.length || !secret?.length) return false;
  const fixed = (value: string | Uint8Array) => Buffer.from(contentDigest(value), 'hex');
  return timingSafeEqual(fixed(presented), fixed(secret));
}
