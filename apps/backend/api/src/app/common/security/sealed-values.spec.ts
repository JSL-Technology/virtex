import * as crypto from 'crypto';
import { environmentWith, type Variables } from '../../config/testing/environment';
import { SealedValues } from './sealed-values';

const SECRET = 'a'.repeat(64);
const NEXT = 'b'.repeat(64);
const SALT = 'c'.repeat(32);
const DOCUMENT = '001-0000000-1';

const build = (variables: Variables = {}) => new SealedValues(environmentWith({ ENCRYPTION_SECRET: SECRET, AUTH_SALT: SALT, ...variables }));
/** The server once the secret has been changed as the guide says. */
const changed = () => build({ ENCRYPTION_SECRET: NEXT, ENCRYPTION_SECRET_PREVIOUS: SECRET });
/** The server once the old secret has been taken out. */
const settled = () => build({ ENCRYPTION_SECRET: NEXT });

/** Byte for byte what each version before this one wrote, with Node alone. */
function written(secret: string, salt: string, content: string, encoding: 'hex' | 'base64url', order: (iv: string, data: string, tag: string) => string, ivBytes = 12): string {
  const iv = crypto.randomBytes(ivBytes);
  const cipher = crypto.createCipheriv('aes-256-gcm', crypto.scryptSync(secret, salt, 32), iv);
  const data = Buffer.concat([cipher.update(content, 'utf8'), cipher.final()]);
  return order(iv.toString(encoding), data.toString(encoding), cipher.getAuthTag().toString(encoding));
}

const PERSONAL = 'virtex-pii-column-salt';
const personalV1 = (secret = SECRET) => written(secret, PERSONAL, DOCUMENT, 'base64url', (iv, data, tag) => `v1.${iv}.${data}.${tag}`);
const personalUnmarked = () => written(SECRET, PERSONAL, DOCUMENT, 'base64url', (iv, data, tag) => `${iv}.${data}.${tag}`);

/** What the version before this one reads: the same bytes, whatever the mark, under its current secret. */
function readByThePreviousVersion(sealed: string, secret: string): string {
  const [, iv, data, tag] = sealed.split('.').map((part) => Buffer.from(part, 'base64url'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', crypto.scryptSync(secret, PERSONAL, 32), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

describe('SealedValues', () => {
  describe.each(['personal-data', 'account-secret'] as const)('for %s', (use) => {
    it('opens what it seals, and never seals the same twice', () => {
      const sealed = build();
      const one = sealed.seal(use, DOCUMENT);
      expect(sealed.open(use, one)).toBe(DOCUMENT);
      expect(one).not.toContain(DOCUMENT);
      expect(sealed.seal(use, DOCUMENT)).not.toBe(one);
      expect(sealed.isSealed(use, one)).toBe(true);
      expect(sealed.isCurrent(use, one)).toBe(true);
    });

    it('still opens everything after the secret is changed, and seals with the new one', () => {
      const before = build().seal(use, DOCUMENT);
      const now = changed();
      expect(now.open(use, before)).toBe(DOCUMENT);
      expect(now.isCurrent(use, before)).toBe(false);

      const again = now.seal(use, now.open(use, before));
      expect(now.isCurrent(use, again)).toBe(true);
      expect(settled().open(use, again)).toBe(DOCUMENT);
    });

    it('says that it cannot, and not something else, when the key is gone', () => {
      expect(() => settled().open(use, build().seal(use, DOCUMENT))).toThrow('auth.stored_secret_could_not_decrypted');
    });

    it('does not open what somebody changed', () => {
      const sealed = build();
      const separator = use === 'personal-data' ? '.' : ':';
      const parts = sealed.seal(use, DOCUMENT).split(separator);
      for (const at of [1, 2, 3]) {
        const touched = parts.map((part, index) => (index === at ? `${part[0] === 'a' ? 'b' : 'a'}${part.slice(1)}` : part));
        expect(() => sealed.open(use, touched.join(separator))).toThrow();
      }
      // GCM takes a shorter tag if asked to, and a shorter one is easier to forge.
      expect(() => sealed.open(use, [...parts.slice(0, 3), parts[3].slice(0, 8)].join(separator))).toThrow();
    });
  });

  it('opens nothing of one use with the keys of the other', () => {
    const sealed = build();
    const [, ...parts] = sealed.seal('account-secret', DOCUMENT).split(':');
    expect(() => sealed.open('personal-data', ['v1', ...parts.map((part) => Buffer.from(part, 'hex').toString('base64url'))].join('.'))).toThrow();
  });

  describe('what was stored before', () => {
    it.each([
      ['with the mark it all had', personalV1],
      ['with no mark', personalUnmarked],
    ])('opens personal data %s, also after the secret is changed', (_, stored) => {
      const value = stored();
      expect(build().open('personal-data', value)).toBe(DOCUMENT);
      expect(changed().open('personal-data', value)).toBe(DOCUMENT);
      expect(build().isCurrent('personal-data', value)).toBe(false);
    });

    it.each([
      ['iv:tag:data (second factors)', written(SECRET, SALT, DOCUMENT, 'hex', (iv, data, tag) => `${iv}:${tag}:${data}`)],
      ['iv:data:tag (identity providers)', written(SECRET, SALT, DOCUMENT, 'hex', (iv, data, tag) => `${iv}:${data}:${tag}`)],
      ['iv:data:tag with a long iv (addresses of sessions)', written(SECRET, SALT, DOCUMENT, 'hex', (iv, data, tag) => `${iv}:${data}:${tag}`, 16)],
      ['iv:tag:data under the first salt', written(SECRET, 'salt', DOCUMENT, 'hex', (iv, data, tag) => `${iv}:${tag}:${data}`)],
    ])('opens %s, also after the secret is changed', (_, value) => {
      expect(build().open('account-secret', value)).toBe(DOCUMENT);
      expect(changed().open('account-secret', value)).toBe(DOCUMENT);
      expect(changed().isCurrent('account-secret', value)).toBe(false);
    });

    it('opens the AES-CBC of the first secrets', () => {
      const iv = crypto.randomBytes(16);
      const cipher = crypto.createCipheriv('aes-256-cbc', crypto.scryptSync(SECRET, SALT, 32), iv);
      const data = Buffer.concat([cipher.update(DOCUMENT, 'utf8'), cipher.final()]);
      expect(build().open('account-secret', `${iv.toString('hex')}:${data.toString('hex')}`)).toBe(DOCUMENT);
    });

    it('knows what was stored before being sealed', () => {
      for (const clear of [DOCUMENT, '00112345678', 'ES91 2100 0418', 'a.b']) expect(build().isSealed('personal-data', clear)).toBe(false);
    });
  });

  // Both run at once while a version is being put in place, and going back to the one before must be possible.
  it('writes personal data the version before this one can read', () => {
    expect(readByThePreviousVersion(build().seal('personal-data', DOCUMENT), SECRET)).toBe(DOCUMENT);
  });

  describe('the fingerprint of what is sealed', () => {
    it('is the same for the same document, and needs the key', () => {
      const sealed = build();
      expect(sealed.fingerprint(` ${DOCUMENT} `)).toBe(sealed.fingerprint(DOCUMENT));
      expect(sealed.fingerprint(DOCUMENT)).not.toBe(settled().fingerprint(DOCUMENT));
      expect(sealed.fingerprint('')).toBeNull();
      expect(sealed.fingerprints(null)).toEqual([]);
    });

    it('is the one the version before this one wrote', () => {
      const before = crypto.createHmac('sha256', crypto.scryptSync(SECRET, PERSONAL, 32)).update(DOCUMENT).digest('hex');
      expect(build().fingerprint(DOCUMENT)).toBe(before);
    });

    it('is two while the secret is being changed: the one of today first', () => {
      expect(changed().fingerprints(DOCUMENT)).toEqual([settled().fingerprint(DOCUMENT), build().fingerprint(DOCUMENT)]);
    });
  });

  it('is changing its key only while there is another one', () => {
    expect(build().isChangingKey()).toBe(false);
    expect(build({ ENCRYPTION_SECRET_PREVIOUS: SECRET }).isChangingKey()).toBe(false);
    expect(changed().isChangingKey()).toBe(true);
  });
});
