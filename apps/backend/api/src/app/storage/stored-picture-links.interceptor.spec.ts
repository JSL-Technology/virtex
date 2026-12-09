import type { ConfigService } from '@nestjs/config';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { StoredPictureLinksInterceptor } from './stored-picture-links.interceptor';
import { STORED_PICTURES, ShowsStoredPictures, StoredPictureSlot, storedPicturesIn } from './stored-pictures';
import { StorageLinks } from './storage-links';

/**
 * Storage links whatever a response object declares under `STORED_PICTURES`, knowing no domain
 * (ARQ-07). Identity's own cases are in `auth/dto/user-response-pictures.spec.ts`.
 */
describe('StoredPictureLinksInterceptor', () => {
  const NOW = 1_780_000_123_456;
  const KEY = 'logos/2f0c1d9e-0000-4000-8000-000000000001/1780000000000-0123456789abcdef0123456789abcdef.png';
  const links = new StorageLinks({
    get: () => undefined,
    getOrThrow: (name: string) =>
      ({ ENCRYPTION_SECRET: 'qa-only-secret-for-picture-links-0123456789', API_PUBLIC_URL: 'https://api.virtex.test/api/v1' })[name],
  } as unknown as ConfigService);
  const interceptor = new StoredPictureLinksInterceptor(links);

  /** Any module's DTO: a product with a photo, say. */
  class Picture implements ShowsStoredPictures {
    url: string | null = null;
    shown = 0;
    constructor(
      readonly key: string | null,
      readonly fallback: string | null = null,
    ) {}
    [STORED_PICTURES](): readonly StoredPictureSlot[] {
      return [{ storageKey: this.key, fallback: this.fallback, show: (url) => ((this.url = url), this.shown++) }];
    }
  }

  it('links a declared picture wherever the API puts it: the body, a field, a list', () => {
    const alone = new Picture(KEY);
    const inField = new Picture(KEY);
    const inList = [new Picture(KEY), new Picture(null, 'https://idp.example/photo')];
    interceptor.link(alone, NOW);
    interceptor.link({ product: inField, data: inList }, NOW);

    for (const picture of [alone, inField, inList[0]]) expect(picture.url).toBe(links.objectUrl(KEY, NOW));
    expect(inList[1].url).toBe('https://idp.example/photo');
  });

  it('each object once, however many places carry it', () => {
    const shared = new Picture(KEY);
    expect(storedPicturesIn({ a: shared, b: [shared, shared] })).toHaveLength(1);
    interceptor.link({ a: shared, b: [shared] }, NOW);
    expect(shared.shown).toBe(1);
  });

  it('passes through what declares no picture, unchanged', () => {
    for (const body of [null, undefined, 'texto', 42, { items: [1, 2] }, [{ id: 'x' }], { [Symbol.for('other')]: () => [] }]) {
      expect(interceptor.link(body, NOW)).toBe(body);
    }
  });

  it('the declaration is never sent: a symbol is not a field', () => {
    expect(JSON.stringify(new Picture(KEY))).not.toContain('storedPictures');
  });

  it('acts on HTTP responses, and leaves every other kind of call alone', async () => {
    const rpc = new Picture(KEY);
    await lastValueFrom(interceptor.intercept({ getType: () => 'rpc' } as unknown as ExecutionContext, { handle: () => of(rpc) } as CallHandler));
    expect(rpc.url).toBeNull();

    const http = new Picture(KEY);
    await lastValueFrom(interceptor.intercept({ getType: () => 'http' } as unknown as ExecutionContext, { handle: () => of(http) } as CallHandler));
    expect(http.url).toMatch(/^https:\/\/api\.virtex\.test\/api\/v1\/storage\/objects\?key=/);
  });
});
