import * as crypto from 'crypto';
import { ValueTransformer } from 'typeorm';

/**
 * Column-level encryption for personal data at rest (cédula, bank account number).
 *
 * ## Why the payroll register needs this
 *
 * An employee's national id and bank account are the two fields a leak of the `employees` table
 * turns into identity theft and misdirected wages. They must never sit in the database in the
 * clear, and they must not be readable from a database backup, a replica, or a DBA's `SELECT *`.
 * Row-level security scopes *which tenant* sees a row; it does nothing about what the bytes say to
 * anyone holding the storage. So these columns are sealed with authenticated encryption and only
 * the application, holding the key, can read them.
 *
 * ## Construction
 *
 * AES-256-GCM, the primitive of `CryptoUtil`, under a key of its own: `scrypt` of `ENCRYPTION_SECRET`
 * with a salt for personal data, so the auth secrets' key does not open payroll data and the other
 * way round. A fresh 96-bit IV per value means the same cédula encrypts to a different ciphertext
 * every time, so the column does not leak equality; the 128-bit GCM tag makes tampering a decrypt
 * failure rather than a silently wrong number. The ORM builds this transformer, so it cannot inject
 * `CryptoUtil`; `tools/verify/crypto-single-derivation.mjs` names it as the one other implementation.
 *
 * ## One shape
 *
 * `v1.iv.ciphertext.tag`, each part base64url ({@link SEALED_COLUMN_PATTERN}). `v1` names the format,
 * not a key. Every column this transformer maps carries a CHECK with the same pattern
 * (`SealedColumnsHoldOnlySealedValues1790203100000`), so the database refuses plaintext and any other
 * shape, whoever writes it. Reading a value in another shape fails: there is none to read.
 *
 * Until then a read returned a value without a sealed shape untouched («written before the column was
 * encrypted, or by a seed»), accepted an unversioned three-part shape, and, without
 * `ENCRYPTION_SECRET` in development, sealed under a key literal written in this file. A plaintext
 * cédula in the column read back as if it had been sealed; the literal key sealed real data on any
 * machine whose configuration missed the secret.
 *
 * ## Key rotation
 *
 * Point `ENCRYPTION_SECRET` at the new secret and keep the outgoing one in
 * `ENCRYPTION_SECRET_PREVIOUS`. New values are sealed under the current key; a value is opened by
 * whichever key of the two authenticates it, as `CryptoUtil` does, so rotating again and again needs
 * no change to the code. Until then the format named the key (`v1` the current secret, `v0` the
 * previous one) and nothing ever wrote `v0`: after a rotation every stored value still said `v1`, was
 * opened with the new secret, and failed. The blind indexes are keyed on the current key too: a
 * rotation recomputes them in the same pass that re-seals the columns.
 */

/**
 * The one shape a sealed column holds: `v1.`, then the IV (12 bytes), the ciphertext and the tag
 * (16 bytes), base64url without padding. Written in a form PostgreSQL's regular expressions read the
 * same way: the CHECK on each column is this pattern.
 */
export const SEALED_COLUMN_PATTERN = '^v1\\.([A-Za-z0-9_-]{16})\\.([A-Za-z0-9_-]+)\\.([A-Za-z0-9_-]{22})$';
const SEALED_COLUMN = new RegExp(SEALED_COLUMN_PATTERN);

/** The CHECK of a column this transformer maps: its entity declares it with `@Check`. */
export function sealedColumnCheck(column: string): string {
  return `"${column}" ~ '${SEALED_COLUMN_PATTERN}'`;
}

const KEY_SALT = 'virtex-pii-column-salt';

let ring: { secret: string; previous: string | undefined; keys: Buffer[] } | undefined;

/**
 * The current key first, then the previous one when a rotation configures it.
 *
 * `ENCRYPTION_SECRET` is mandatory in every environment (`env.validation.ts`); without it this throws
 * rather than seal personal data under anything else. Derived again only when the configuration
 * changes.
 */
function keys(): Buffer[] {
  const secret = process.env.ENCRYPTION_SECRET;
  if (!secret) {
    throw new Error('ENCRYPTION_SECRET is required to seal personal data.');
  }
  const previous = process.env.ENCRYPTION_SECRET_PREVIOUS?.trim() || undefined;
  if (ring?.secret !== secret || ring.previous !== previous) {
    ring = {
      secret,
      previous,
      keys: [secret, ...(previous ? [previous] : [])].map((material) => crypto.scryptSync(material, KEY_SALT, 32)),
    };
  }
  return ring.keys;
}

function seal(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keys()[0], iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64url'), ciphertext.toString('base64url'), tag.toString('base64url')].join('.');
}

function open(token: string): string {
  const parts = SEALED_COLUMN.exec(token);
  if (!parts) throw new Error('A sealed column holds a value that is not sealed');
  const [, iv, data, tag] = parts;
  for (const key of keys()) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'), { authTagLength: 16 });
      decipher.setAuthTag(Buffer.from(tag, 'base64url'));
      return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
    } catch {
      // The next key. A wrong key and a tampered value fail the same way, by design.
    }
  }
  throw new Error('Failed to decrypt: no key in the ring authenticated this value');
}

/**
 * A TypeORM transformer that encrypts on write and decrypts on read.
 *
 * Declared on a `text` column: the sealed form is longer than the plaintext and is not a number, a
 * date, or anything a database index over the value would be meaningful on. When a column must be
 * looked up or kept unique without being decrypted, store a {@link blindIndex} of it alongside.
 */
export const encryptedColumnTransformer: ValueTransformer = {
  to: (value: string | null | undefined): string | null => {
    if (value === null || value === undefined || value === '') return null;
    return seal(String(value));
  },
  from: (value: string | null): string | null => {
    if (value === null || value === undefined) return null;
    return open(value);
  },
};

/**
 * A deterministic, keyed fingerprint of a sensitive value, for lookup and uniqueness.
 *
 * Encryption is non-deterministic on purpose, so the ciphertext cannot be searched or constrained
 * unique. A blind index — HMAC-SHA-256 under the same secret — is deterministic, so two rows with
 * the same cédula produce the same index and a unique constraint on it enforces "one employee per
 * cédula per tenant" without the database ever seeing the cédula itself. It is keyed rather than a
 * plain hash so the short, low-entropy space of a national id cannot be brute-forced from a leaked
 * index alone.
 */
export function blindIndex(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null;
  // Keyed on the current key. A secret rotation therefore requires recomputing blind indexes in the
  // same pass that re-encrypts the columns — both are functions of the same key by design.
  return crypto
    .createHmac('sha256', keys()[0])
    .update(String(value).trim())
    .digest('hex');
}
