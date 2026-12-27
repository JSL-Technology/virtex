/**
 * The keys that seal signing certificates and range secrets at rest (audit 2026-12-13, A-06).
 *
 * ## Why a keyring and not one key
 *
 * Everything the vault held was sealed under `SIGNING_CERT_ENCRYPTION_KEY` and nothing said so: the
 * envelope carried no key id, so changing the secret made every stored certificate unreadable, and
 * the only way to rotate was to have every company upload its certificate again. A provider of
 * electronic invoicing (PSFE) cannot work like that — a key suspected of exposure must be replaced
 * at once, and the material it sealed re-sealed under the new one without anybody's help.
 *
 * So every envelope names the key that sealed it, the columns that hold one say which key that was
 * (`encryption_key_id`), and the configuration is a ring:
 *
 * - **The active key** seals everything new. It is the KMS key when `SIGNING_CERT_KMS_KEY` is set,
 *   otherwise the local secret `SIGNING_CERT_ENCRYPTION_KEY`.
 * - **Every other key** only opens what it sealed: the local secret while a KMS key is active, and
 *   the retired keys of `SIGNING_CERT_RETIRED_KEYS`.
 *
 * `SigningKeyRotationService` re-seals, tenant by tenant, every record whose key is not the active
 * one; once it reports nothing left, a retired key can be removed from the configuration.
 *
 * ## The two kinds of key
 *
 * - `local`: a secret of at least 16 characters; each record gets its own random salt and an
 *   AES-256 key derived from the secret with scrypt.
 * - `kms`: a key in AWS KMS. Each record gets its own data key from `GenerateDataKey`; the envelope
 *   stores it wrapped, so the secret that opens a certificate never exists outside KMS at rest, and
 *   access is governed (and audited) by the key's policy. Envelope encryption: KMS seals 32 bytes per
 *   record, never the certificate itself.
 *
 * Ids are part of every stored envelope: once a record carries one, its key must stay in the ring
 * under that id until the rotation has moved the record off it.
 */
import type { Environment } from '../../config/environment';

export type SigningKey =
  | { readonly id: string; readonly kind: 'local'; readonly secret: string }
  | { readonly id: string; readonly kind: 'kms'; readonly keyArn: string };

export interface SigningKeyring {
  /** What new material is sealed with. */
  readonly active: SigningKey;
  /** Every key that may open something, the active one included. */
  readonly keys: ReadonlyMap<string, SigningKey>;
}

/** Letters, digits, `-` and `_`: an id travels inside a `:`-separated envelope. */
const SIGNING_KEY_ID = /^[A-Za-z0-9_-]{1,40}$/;
const MIN_SECRET_LENGTH = 16;

/** The configuration is wrong, in a way only the operator can fix. */
export class SigningKeyringError extends Error {}

/**
 * Reads the ring from configuration. Throws `SigningKeyringError` naming the variable at fault;
 * returns null where no key is configured at all (a deployment that issues no electronic document).
 */
export function signingKeyringFrom(config: Environment): SigningKeyring | null {
  const keys = new Map<string, SigningKey>();
  const add = (key: SigningKey, variable: string) => {
    if (!SIGNING_KEY_ID.test(key.id)) {
      throw new SigningKeyringError(`${variable}: the key id «${key.id}» may only hold letters, digits, - and _ (40 at most).`);
    }
    if (keys.has(key.id)) {
      throw new SigningKeyringError(`${variable}: the key id «${key.id}» is used twice in the signing keyring.`);
    }
    if (key.kind === 'local' && key.secret.length < MIN_SECRET_LENGTH) {
      throw new SigningKeyringError(`${variable}: the secret of «${key.id}» is shorter than ${MIN_SECRET_LENGTH} characters.`);
    }
    if (key.kind === 'kms' && !key.keyArn.trim()) {
      throw new SigningKeyringError(`${variable}: the KMS key of «${key.id}» is empty.`);
    }
    keys.set(key.id, key);
    return key;
  };

  // The secret exactly as configured: trimming it would derive another key than the one that sealed.
  const secret = config.get('SIGNING_CERT_ENCRYPTION_KEY');
  const local = secret
    ? add({ id: config.get('SIGNING_CERT_ENCRYPTION_KEY_ID'), kind: 'local', secret }, 'SIGNING_CERT_ENCRYPTION_KEY')
    : null;
  const kmsArn = config.get('SIGNING_CERT_KMS_KEY')?.trim();
  const kms = kmsArn
    ? add({ id: config.get('SIGNING_CERT_KMS_KEY_ID'), kind: 'kms', keyArn: kmsArn }, 'SIGNING_CERT_KMS_KEY')
    : null;

  for (const retired of retiredKeys(config)) add(retired, 'SIGNING_CERT_RETIRED_KEYS');

  const active = kms ?? local;
  if (!active) {
    if (keys.size) {
      throw new SigningKeyringError(
        'SIGNING_CERT_RETIRED_KEYS is set but no active key is: set SIGNING_CERT_ENCRYPTION_KEY or SIGNING_CERT_KMS_KEY.',
      );
    }
    return null;
  }
  return { active, keys };
}

/** The keys that only open: what `SIGNING_CERT_RETIRED_KEYS` holds, as members of the ring. */
function retiredKeys(config: Environment): SigningKey[] {
  return Object.entries(config.get('SIGNING_CERT_RETIRED_KEYS') ?? {}).map(([id, value]): SigningKey =>
    typeof value === 'string' ? { id, kind: 'local', secret: value } : { id, kind: 'kms', keyArn: value.kms },
  );
}
