import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

/** The standard sizes of GCM: a 96-bit nonce and a 128-bit tag (NIST SP 800-38D). */
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

/** Something encrypted, and what is needed to know that nobody changed it. */
export interface Encrypted {
  readonly iv: Buffer;
  readonly data: Buffer;
  readonly tag: Buffer;
}

/**
 * AES-256-GCM: encrypts, and lets whoever decrypts know that it is what was encrypted.
 *
 * The only cipher of the server. What seals with it differs in the key and in how the pieces are
 * written down, and each has its owner: `SealedValues` for what is stored, the certificate vault,
 * the cookie of a sign-in with an identity provider and the delivery of a key to a till.
 *
 * `binding` travels in the clear beside it and is part of what the tag vouches for: the same
 * content under another binding does not open.
 */
export function encryptWith(key: Buffer, content: string | Uint8Array, binding?: Uint8Array): Encrypted {
  const iv = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
  if (binding) cipher.setAAD(binding);
  const data = Buffer.concat([cipher.update(typeof content === 'string' ? Buffer.from(content, 'utf8') : content), cipher.final()]);
  return { iv, data, tag: cipher.getAuthTag() };
}

/** Throws when the key is not the one, or when a single bit is not what was encrypted. */
export function decryptWith(key: Buffer, { iv, data, tag }: Encrypted, binding?: Uint8Array): Buffer {
  // A shorter tag is easier to forge, and GCM would accept one if asked to.
  if (tag.length !== TAG_BYTES) throw new Error('The authentication tag has the wrong length.');
  const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
  if (binding) decipher.setAAD(binding);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

/** What was encrypted before 2026 with AES-256-CBC, which does not notice a change. Only read. */
export function decryptUnauthenticated(key: Buffer, iv: Buffer, data: Buffer): Buffer {
  const decipher = createDecipheriv('aes-256-cbc', key, iv);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}
