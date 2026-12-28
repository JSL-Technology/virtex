import { hkdfSync, scryptSync } from 'crypto';

const KEY_BYTES = 32;

/**
 * A key from a secret and a salt, slowly: a secret that turned out to be weak costs as much to try
 * as the salt it is used with.
 */
export function stretchedKey(secret: string, salt: string | Buffer): Buffer {
  return scryptSync(secret, salt, KEY_BYTES);
}

/**
 * One of the keys a strong secret gives, told apart by what it is for (RFC 5869). Whoever gets one
 * learns nothing of the others, nor of the secret.
 */
export function keyLabelled(secret: string, label: string): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), label, KEY_BYTES));
}
