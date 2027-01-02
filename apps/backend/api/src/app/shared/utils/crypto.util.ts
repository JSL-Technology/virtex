import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';

/**
 * The one shape a sealed value has: `v2:` and the IV (12 bytes), the ciphertext and the tag (16 bytes),
 * in lower-case hex. Written in a form PostgreSQL's regular expressions read the same way: the CHECK on
 * each sealed column is this pattern.
 */
export const SEALED_VALUE_PATTERN = '^v2:([0-9a-f]{24}):((?:[0-9a-f]{2})*):([0-9a-f]{32})$';
const SEALED_VALUE = new RegExp(SEALED_VALUE_PATTERN);

/** The CHECK of a column that holds a value this cipher sealed: an entity declares it with `@Check`. */
export function sealedValueCheck(column: string): string {
  return `"${column}" ~ '${SEALED_VALUE_PATTERN}'`;
}

/**
 * The one place this application encrypts data at rest.
 *
 * ## Why there is exactly one
 *
 * There were three, and they did not agree. `CryptoUtil`, `TokenService.encryptIp` and
 * `SecretEncryptionService` each derived their own key from `ENCRYPTION_SECRET` + `AUTH_SALT` and
 * each serialised the result differently — `iv:tag:ct` here, `iv:ct:tag` in the other two. That is
 * not a stylistic difference: `refresh_tokens.encrypted_ip` was written by BOTH
 * `TokenService.encryptIp` (on issue) and `SessionService.encryptIp` → this class (on refresh), so
 * one column held two mutually unreadable formats. Nothing read the column, so nothing ever
 * noticed; the forensic capability it exists to provide did not exist.
 *
 * A comment in `session.service.ts` claimed this had been fixed and that the third derivation was
 * "removed". It had been removed from one caller. Now there is one implementation, and
 * `tools/verify/crypto-single-derivation.mjs` fails the build if a second one appears.
 *
 * ## Format
 *
 * One shape, `v2:iv:ct:tag`, all lower-case hex: a 96-bit IV, the ciphertext and a 128-bit tag
 * ({@link SEALED_VALUE_PATTERN}). `decrypt` reads that shape and nothing else, and every column that
 * holds one carries a CHECK with the same pattern (`SealedColumnsHoldOnlySealedValues1790203100000`):
 * a value in any other shape cannot be stored, so there is nothing to read it as.
 *
 * Until then `decrypt` also read the shapes the earlier implementations had written (`iv:tag:ct`,
 * `iv:ct:tag` by trial, the unauthenticated AES-256-CBC `iv:ct`), and a key derived from the literal
 * salt `'salt'`. No published version ever wrote them, and no database holds one: the migration
 * proves it before it adds the CHECKs.
 *
 * ## Key rotation
 *
 * `ENCRYPTION_SECRET_PREVIOUS` is accepted for DECRYPTION only. Writing always uses the current
 * secret, so data re-encrypts itself as it is touched and the old secret can be dropped once the
 * longest-lived ciphertext has been rewritten. GCM authenticates, so a value is opened by the key
 * that sealed it and fails cleanly under any other: trying the ring newest first never returns
 * plausible garbage. This mirrors `RS_RETIRED_PUBLIC_KEYS` in `KeyManagementService`, the same idea
 * for signing keys.
 */
@Injectable()
export class CryptoUtil {
  private readonly logger = new Logger(CryptoUtil.name);

  private readonly algorithm = 'aes-256-gcm';
  /** GCM's standard IV width (96 bits). */
  private readonly ivLength = 12;
  /** GCM's authentication tag width (128 bits). */
  private readonly tagLength = 16;

  /** The key new data is written with. */
  private readonly key: Buffer;
  /** Every key that may decrypt, newest first. Includes `key`. */
  private readonly decryptionKeys: Buffer[];

  constructor(private configService: ConfigService) {
    // `getOrThrow`, not `get` with a literal fallback. The previous implementation fell back to
    // the salt `'default-salt-change-me-in-prod'` whenever `AUTH_SALT` was absent and NODE_ENV was
    // not exactly `production` — a value that `auth.config.ts` itself classifies as an insecure
    // placeholder, on a path that classification never reached. Both variables are in
    // `CRYPTOGRAPHIC_SECRETS`, so the schema already guarantees they exist.
    const secret = this.configService.getOrThrow<string>('ENCRYPTION_SECRET');
    const salt = this.configService.getOrThrow<string>('AUTH_SALT');

    this.key = crypto.scryptSync(secret, salt, 32);

    const keys = [this.key];

    // Rotation: the outgoing secret still decrypts what it wrote.
    const previous = this.configService.get<string>('ENCRYPTION_SECRET_PREVIOUS');
    if (previous?.trim()) {
      keys.push(crypto.scryptSync(previous, salt, 32));
      this.logger.log(
        { event: 'encryption_key_rotation_active' },
        'ENCRYPTION_SECRET_PREVIOUS is set: decrypting with two keys, writing with the current one.',
      );
    }

    this.decryptionKeys = keys;
  }

  encrypt(text: string): string {
    const iv = crypto.randomBytes(this.ivLength);
    const cipher = crypto.createCipheriv(this.algorithm, this.key, iv);
    const ct = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v2:${iv.toString('hex')}:${ct.toString('hex')}:${tag.toString('hex')}`;
  }

  decrypt(text: string): string {
    const parts = SEALED_VALUE.exec(text);
    if (!parts) throw new Error('Invalid encryption format');
    const [, iv, ct, tag] = parts;
    return this.tryKeys((key) => this.gcm(key, iv, ct, tag));
  }

  /** Try each key in the ring, newest first, and report only that it failed. */
  private tryKeys(attempt: (key: Buffer) => string): string {
    for (const key of this.decryptionKeys) {
      try {
        return attempt(key);
      } catch {
        // Next key. A failure here is indistinguishable from "wrong key" by design.
      }
    }
    throw new Error('Failed to decrypt: no key in the ring authenticated this value');
  }

  private gcm(key: Buffer, ivHex: string, ctHex: string, tagHex: string): string {
    const decipher = crypto.createDecipheriv(this.algorithm, key, Buffer.from(ivHex, 'hex'), {
      authTagLength: this.tagLength,
    });
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(ctHex, 'hex')), decipher.final()]).toString('utf8');
  }
}
