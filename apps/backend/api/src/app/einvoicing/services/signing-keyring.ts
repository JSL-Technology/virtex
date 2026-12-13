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

export type SigningKey =
  | { readonly id: string; readonly kind: 'local'; readonly secret: string }
  | { readonly id: string; readonly kind: 'kms'; readonly keyArn: string };

export interface SigningKeyring {
  /** What new material is sealed with. */
  readonly active: SigningKey;
  /** Every key that may open something, the active one included. */
  readonly keys: ReadonlyMap<string, SigningKey>;
}

/** The id a local secret has when the configuration names none. */
export const DEFAULT_LOCAL_KEY_ID = 'local-1';
/** The id a KMS key has when the configuration names none. */
export const DEFAULT_KMS_KEY_ID = 'kms-1';

/** Letters, digits, `-` and `_`: an id travels inside a `:`-separated envelope. */
export const SIGNING_KEY_ID = /^[A-Za-z0-9_-]{1,40}$/;
const MIN_SECRET_LENGTH = 16;

/** The configuration is wrong, in a way only the operator can fix. */
export class SigningKeyringError extends Error {}

/**
 * Reads the ring from configuration. Throws `SigningKeyringError` naming the variable at fault;
 * returns null where no key is configured at all (a deployment that issues no electronic document).
 */
export function signingKeyringFrom(get: (name: string) => string | undefined): SigningKeyring | null {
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
  const rawSecret = get('SIGNING_CERT_ENCRYPTION_KEY');
  const secret = rawSecret?.trim() ? rawSecret : undefined;
  const local = secret
    ? add({ id: clean(get('SIGNING_CERT_ENCRYPTION_KEY_ID')) ?? DEFAULT_LOCAL_KEY_ID, kind: 'local', secret }, 'SIGNING_CERT_ENCRYPTION_KEY')
    : null;
  const kmsArn = clean(get('SIGNING_CERT_KMS_KEY'));
  const kms = kmsArn
    ? add({ id: clean(get('SIGNING_CERT_KMS_KEY_ID')) ?? DEFAULT_KMS_KEY_ID, kind: 'kms', keyArn: kmsArn }, 'SIGNING_CERT_KMS_KEY')
    : null;

  for (const retired of retiredKeys(get('SIGNING_CERT_RETIRED_KEYS'))) add(retired, 'SIGNING_CERT_RETIRED_KEYS');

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

/**
 * `SIGNING_CERT_RETIRED_KEYS`: a JSON object from key id to what opens it — the local secret as a
 * string, or `{ "kms": "<key ARN or alias>" }`. JSON because a secret may contain any character a
 * list separator would.
 */
function retiredKeys(raw: string | undefined): SigningKey[] {
  const text = clean(raw);
  if (!text) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new SigningKeyringError('SIGNING_CERT_RETIRED_KEYS is not valid JSON: write {"<id>": "<secret>"} or {"<id>": {"kms": "<arn>"}}.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new SigningKeyringError('SIGNING_CERT_RETIRED_KEYS must be a JSON object from key id to its secret or {"kms": "<arn>"}.');
  }
  return Object.entries(parsed as Record<string, unknown>).map(([id, value]): SigningKey => {
    if (typeof value === 'string') return { id, kind: 'local', secret: value };
    const arn = value && typeof value === 'object' ? (value as { kms?: unknown }).kms : undefined;
    if (typeof arn === 'string') return { id, kind: 'kms', keyArn: arn };
    throw new SigningKeyringError(`SIGNING_CERT_RETIRED_KEYS: «${id}» must be a secret or {"kms": "<arn>"}.`);
  });
}

function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}
