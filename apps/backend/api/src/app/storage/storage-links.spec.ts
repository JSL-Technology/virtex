import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { StorageLinks } from './storage-links';

/**
 * Signed links to stored objects: the only way an object is reachable without the API's own
 * permission checks, so a link must name exactly one object, for a bounded time, and be impossible
 * to make without the server's secret.
 */
describe('StorageLinks', () => {
  const TTL = 3_600;
  const KEY = 'logos/2f0c1d9e-0000-4000-8000-000000000001/1780000000000-00112233445566778899aabbccddeeff.png';
  const NOW = 1_780_000_123_456; // ms

  const config = (values: Record<string, unknown>): ConfigService =>
    ({
      get: (name: string) => values[name],
      getOrThrow: (name: string) => {
        if (values[name] === undefined) throw new Error(`missing ${name}`);
        return values[name];
      },
    }) as unknown as ConfigService;

  const links = (overrides: Record<string, unknown> = {}) =>
    new StorageLinks(
      config({
        ENCRYPTION_SECRET: 'qa-only-secret-for-storage-links-0123456789',
        API_PUBLIC_URL: 'https://api.virtex.test/api/v1/',
        STORAGE_LINK_TTL_SECONDS: TTL,
        ...overrides,
      }),
    );

  /** The three parts a request brings back. */
  const partsOf = (url: string) => {
    const parsed = new URL(url);
    return {
      path: parsed.pathname,
      token: parsed.searchParams.get('key') as string,
      expires: parsed.searchParams.get('expires') as string,
      signature: parsed.searchParams.get('signature') as string,
    };
  };

  afterEach(() => jest.restoreAllMocks());

  it('leads to the objects route of the public API, naming the key in base64url in the query', () => {
    const url = links().objectUrl(KEY, NOW);
    const { path, token } = partsOf(url);
    expect(url.startsWith('https://api.virtex.test/api/v1/storage/objects?key=')).toBe(true);
    expect(path).toBe('/api/v1/storage/objects');
    expect(Buffer.from(token, 'base64url').toString('utf8')).toBe(KEY);
  });

  it('keeps the key out of the path, where the router refuses a parameter over 100 characters', () => {
    const service = links();
    const long = `${'segmento/'.repeat(40)}1780000000000-00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff.jpeg`;
    expect(long.length).toBeLessThanOrEqual(512);
    const { path, token, expires, signature } = partsOf(service.objectUrl(long, NOW));
    expect(token.length).toBeGreaterThan(100);
    expect(path).toBe('/api/v1/storage/objects');
    expect(service.resolve(token, expires, signature, NOW)).toEqual({ status: 'valid', storageKey: long, expiresAt: Number(expires) });
  });

  it('resolves back to the key it was made for, while in date', () => {
    const service = links();
    const { token, expires, signature } = partsOf(service.objectUrl(KEY, NOW));
    expect(service.resolve(token, expires, signature, NOW)).toEqual({ status: 'valid', storageKey: KEY, expiresAt: Number(expires) });
  });

  it('lasts between one and two windows, and is the same link for everyone within a window', () => {
    const service = links();
    const windowStart = Math.floor(NOW / 1000 / TTL) * TTL * 1000;
    const early = service.objectUrl(KEY, windowStart);
    const late = service.objectUrl(KEY, windowStart + TTL * 1000 - 1);
    expect(late).toBe(early);

    const expiresAt = Number(partsOf(early).expires);
    expect(expiresAt - windowStart / 1000).toBe(2 * TTL);
    expect(expiresAt - (windowStart + TTL * 1000 - 1) / 1000).toBeGreaterThan(TTL);

    const next = service.objectUrl(KEY, windowStart + TTL * 1000);
    expect(next).not.toBe(early);
    expect(Number(partsOf(next).expires)).toBe(expiresAt + TTL);
  });

  it('is expired after its expiry, and only then', () => {
    const service = links();
    const { token, expires, signature } = partsOf(service.objectUrl(KEY, NOW));
    const expiresAtMs = Number(expires) * 1000;
    expect(service.resolve(token, expires, signature, expiresAtMs - 1).status).toBe('valid');
    expect(service.resolve(token, expires, signature, expiresAtMs)).toEqual({ status: 'expired' });
  });

  it('is invalid when its key, its expiry or its signature is changed', () => {
    const service = links();
    const { token, expires, signature } = partsOf(service.objectUrl(KEY, NOW));
    const otherKey = KEY.replace('1780000000000', '1780000000001');
    const otherToken = Buffer.from(otherKey, 'utf8').toString('base64url');
    const flipped = (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1);

    expect(service.resolve(otherToken, expires, signature, NOW)).toEqual({ status: 'invalid' });
    expect(service.resolve(token, String(Number(expires) + TTL), signature, NOW)).toEqual({ status: 'invalid' });
    expect(service.resolve(token, expires, flipped, NOW)).toEqual({ status: 'invalid' });
  });

  it('tells "expired" only about a link this server really issued', () => {
    const service = links();
    const { token, expires } = partsOf(service.objectUrl(KEY, NOW));
    const forged = 'A'.repeat(43);
    expect(service.resolve(token, expires, forged, Number(expires) * 1000 + 1)).toEqual({ status: 'invalid' });
  });

  it('is invalid when made with another secret', () => {
    const ours = links();
    const theirs = links({ ENCRYPTION_SECRET: 'another-qa-only-secret-for-storage-links-987' });
    const { token, expires, signature } = partsOf(theirs.objectUrl(KEY, NOW));
    expect(ours.resolve(token, expires, signature, NOW)).toEqual({ status: 'invalid' });
  });

  it('is invalid when it lasts longer than this configuration ever issues', () => {
    const service = links();
    // Genuinely signed, but minted as if ten windows from now: no link of the current policy.
    const { token, expires, signature } = partsOf(service.objectUrl(KEY, NOW + 10 * TTL * 1000));
    expect(service.resolve(token, expires, signature, NOW)).toEqual({ status: 'invalid' });
  });

  it('allows a minute of clock skew at the far end', () => {
    const service = links();
    const { token, expires, signature } = partsOf(service.objectUrl(KEY, NOW));
    // The latest a fresh link can expire is two windows from the start of this one.
    const nowSeconds = Number(expires) - 2 * TTL - 30;
    expect(service.resolve(token, expires, signature, nowSeconds * 1000).status).toBe('valid');
  });

  it('refuses malformed parameters before doing any work', () => {
    const service = links();
    const { token, expires, signature } = partsOf(service.objectUrl(KEY, NOW));
    const cases: Array<[unknown, unknown, unknown]> = [
      [undefined, expires, signature],
      [token, undefined, signature],
      [token, expires, undefined],
      [token, [expires, expires], signature],
      [token, '-1', signature],
      [token, '1e10', signature],
      [token, expires, `${signature}=`],
      [`${token}=`, expires, signature],
      [token.replace(/./, '+'), expires, signature],
      ['', expires, signature],
    ];
    for (const [t, e, s] of cases) {
      expect(service.resolve(t, e, s, NOW)).toEqual({ status: 'invalid' });
    }
  });

  it('refuses a token that is not the canonical encoding of a key', () => {
    const service = links();
    const traversal = Buffer.from('../../etc/passwd', 'utf8').toString('base64url');
    expect(service.resolve(traversal, '9999999999', 'A'.repeat(43), NOW)).toEqual({ status: 'invalid' });
  });

  it('will not make a link for something that is not a key', () => {
    expect(() => links().objectUrl('../../etc/passwd', NOW)).toThrow('Not a storage key');
  });

  describe('displayUrl', () => {
    it('links a stored picture', () => {
      const service = links();
      expect(service.displayUrl(KEY, 'https://idp.example/photo.jpg', NOW)).toBe(service.objectUrl(KEY, NOW));
    });

    it('falls back to the address the picture already had, else to nothing', () => {
      const service = links();
      expect(service.displayUrl(null, 'https://idp.example/photo.jpg', NOW)).toBe('https://idp.example/photo.jpg');
      expect(service.displayUrl(undefined, undefined, NOW)).toBeNull();
      expect(service.displayUrl('', null, NOW)).toBeNull();
    });

    it('shows a key no driver made as no picture, and says so, instead of failing the response', () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const service = links();
      expect(service.displayUrl('/uploads/avatars/x.png', 'https://idp.example/photo.jpg', NOW)).toBe('https://idp.example/photo.jpg');
      expect(service.displayUrl('../../etc/passwd', null, NOW)).toBeNull();
      expect(warn).toHaveBeenCalledTimes(2);
    });
  });

  describe('configuration', () => {
    it('drops a trailing slash from the public URL', () => {
      expect(links({ API_PUBLIC_URL: 'https://api.virtex.test/api/v1///' }).objectUrl(KEY, NOW)).toMatch(
        /^https:\/\/api\.virtex\.test\/api\/v1\/storage\/objects\?key=/,
      );
    });

    it('defaults to six-hour windows', () => {
      const service = links({ STORAGE_LINK_TTL_SECONDS: undefined });
      const expires = Number(partsOf(service.objectUrl(KEY, NOW)).expires);
      expect(expires % 21_600).toBe(0);
    });

    it('refuses a window that is not a positive whole number of seconds', () => {
      for (const ttl of [0, -5, 1.5, 'six hours']) {
        expect(() => links({ STORAGE_LINK_TTL_SECONDS: ttl })).toThrow('STORAGE_LINK_TTL_SECONDS');
      }
    });

    it('needs the secret and the public URL', () => {
      expect(() => links({ ENCRYPTION_SECRET: undefined })).toThrow('ENCRYPTION_SECRET');
      expect(() => links({ API_PUBLIC_URL: undefined })).toThrow('API_PUBLIC_URL');
    });
  });
});
