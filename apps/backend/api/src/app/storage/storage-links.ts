import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, hkdfSync, timingSafeEqual } from 'crypto';
import { isObjectKey } from './object-keys';

/** What a link says about itself once checked. */
export type ResolvedLink =
  | { status: 'valid'; storageKey: string; expiresAt: number }
  | { status: 'expired' }
  | { status: 'invalid' };

/** HKDF label: the key these links are signed with is used for nothing else. */
const KEY_INFO = 'virtex/storage-links/v1';
/** What the signature covers, besides the key and the expiry: the scheme and its version. */
const SIGNED_PREFIX = 'storage-object:v1';
/** A clock that runs a little ahead of ours does not make a fresh link look forged. */
const CLOCK_SKEW_SECONDS = 60;

/**
 * Links a browser can follow to read a stored object, for every driver.
 *
 * `<API_PUBLIC_URL>/storage/objects?key=<key, base64url>&expires=<unix seconds>&signature=<HMAC>`
 *
 * The key travels in the query, not the path: Fastify's router refuses a path parameter longer than
 * 100 characters (`maxParamLength`) with a 414, and a key — `avatars/<uuid>/<ms>-<32 hex>.png` is
 * already 95 — is longer than that once encoded. A query is bounded only by the request line.
 *
 * A link is a credential for one object until it expires, in the way an S3 presigned URL is, and
 * it is the only way an object is reachable without the API's own permission checks: nothing serves
 * the storage directory, and the bucket is private. They exist for what a page shows in an `<img>`
 * — a person's photo, the company's logo, a product's picture — which a browser fetches without the
 * session's bearer token.
 *
 * Why one scheme instead of each driver's own:
 *  - The local driver's "URL" was `/uploads/<key>`, relative to the page that showed it, on the
 *    browser application's origin — where nothing answers — and the static server that once served
 *    it was a hazard rather than a feature (PLT-STO-04).
 *  - S3's presigned URLs are signed with the task's credentials. With a role, those rotate every few
 *    hours and a URL dies with the session that signed it, so how long a link lasts would depend on
 *    when the credentials were last refreshed.
 *
 * Expiry is cut on fixed windows of `STORAGE_LINK_TTL_SECONDS`: a link minted now expires at the end
 * of the window after this one, so it lasts between one and two windows, and everyone who asks for
 * the same object in the same window gets the same link — which is what lets the browser's cache
 * keep the image instead of fetching it again on every page.
 *
 * The signing key is derived (HKDF-SHA256) from `ENCRYPTION_SECRET` with its own label, so it is
 * independent of the column-encryption key derived from the same secret. Rotating that secret
 * invalidates the links already handed out; a page asks again and gets new ones.
 */
@Injectable()
export class StorageLinks {
  private readonly logger = new Logger(StorageLinks.name);
  private readonly signingKey: Buffer;
  private readonly base: string;
  private readonly ttlSeconds: number;

  constructor(config: ConfigService) {
    const secret = config.getOrThrow<string>('ENCRYPTION_SECRET');
    this.signingKey = Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), KEY_INFO, 32));
    this.base = config.getOrThrow<string>('API_PUBLIC_URL').replace(/\/+$/, '');
    this.ttlSeconds = Number(config.get('STORAGE_LINK_TTL_SECONDS') ?? 21_600);
    if (!Number.isInteger(this.ttlSeconds) || this.ttlSeconds < 1) {
      throw new Error(`STORAGE_LINK_TTL_SECONDS must be a positive whole number of seconds (got ${this.ttlSeconds}).`);
    }
  }

  /** A link to the object, good for at least one window from `now`. */
  objectUrl(storageKey: string, now: number = Date.now()): string {
    if (!isObjectKey(storageKey)) throw new Error(`Not a storage key: ${JSON.stringify(storageKey)}`);
    const expires = (Math.floor(now / 1000 / this.ttlSeconds) + 2) * this.ttlSeconds;
    const token = Buffer.from(storageKey, 'utf8').toString('base64url');
    return `${this.base}/storage/objects?key=${token}&expires=${expires}&signature=${this.sign(storageKey, expires)}`;
  }

  /**
   * What a response shows for a picture: a link to the stored object when there is one, otherwise
   * `fallback` — an address the picture already had elsewhere, such as the photo an identity
   * provider gave at sign-in — otherwise nothing.
   *
   * For reads, which must not fail over a picture: a key this module would never have made (a row
   * written by hand, an old format) is reported and shown as no picture, where `objectUrl` would
   * throw and take the session or the page down with it.
   */
  displayUrl(storageKey: string | null | undefined, fallback: string | null | undefined = null, now: number = Date.now()): string | null {
    if (storageKey) {
      if (isObjectKey(storageKey)) return this.objectUrl(storageKey, now);
      this.logger.warn(`A stored picture has a key no driver made, and is shown as none: ${JSON.stringify(storageKey.slice(0, 120))}`);
    }
    return fallback ?? null;
  }

  /**
   * What a link that came back refers to, if it is one of ours and still in date.
   *
   * The signature is checked before the expiry, so the difference between "expired" and "invalid"
   * is only ever told about a link this server really issued.
   */
  resolve(token: unknown, expires: unknown, signature: unknown, now: number = Date.now()): ResolvedLink {
    if (typeof token !== 'string' || typeof expires !== 'string' || typeof signature !== 'string') return { status: 'invalid' };
    if (!/^[A-Za-z0-9_-]{1,700}$/.test(token) || !/^\d{1,12}$/.test(expires) || !/^[A-Za-z0-9_-]{43}$/.test(signature)) {
      return { status: 'invalid' };
    }
    const storageKey = Buffer.from(token, 'base64url').toString('utf8');
    if (!isObjectKey(storageKey) || Buffer.from(storageKey, 'utf8').toString('base64url') !== token) return { status: 'invalid' };

    const expiresAt = Number(expires);
    const expected = Buffer.from(this.sign(storageKey, expiresAt), 'utf8');
    const given = Buffer.from(signature, 'utf8');
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { status: 'invalid' };

    const nowSeconds = Math.floor(now / 1000);
    if (expiresAt <= nowSeconds) return { status: 'expired' };
    // Longer than this configuration would ever issue: not a link of the current policy.
    if (expiresAt > nowSeconds + 2 * this.ttlSeconds + CLOCK_SKEW_SECONDS) return { status: 'invalid' };
    return { status: 'valid', storageKey, expiresAt };
  }

  private sign(storageKey: string, expires: number): string {
    return createHmac('sha256', this.signingKey).update(`${SIGNED_PREFIX}\n${storageKey}\n${expires}`).digest('base64url');
  }
}
