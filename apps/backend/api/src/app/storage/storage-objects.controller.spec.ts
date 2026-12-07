import { Readable } from 'stream';
import type { ConfigService } from '@nestjs/config';
import { ForbiddenException, NotFoundException, StreamableFile } from '@nestjs/common';
import type { HttpResponse } from '../common/http/http.types';
import { IS_PUBLIC_KEY } from '../security/decorators/public.decorator';
import { StorageObjectsController } from './storage-objects.controller';
import { StorageLinks } from './storage-links';
import { StorageService, StoredFileStream } from './storage.service';

/**
 * Where a signed link leads. Public — an `<img>` carries no bearer token — so the signature is the
 * only credential, and what comes back is served as inert as a browser allows.
 */
describe('StorageObjectsController', () => {
  const TTL = 3_600;
  const ORG = '2f0c1d9e-0000-4000-8000-000000000001';
  const LOGO = `logos/${ORG}/1780000000000-00112233445566778899aabbccddeeff.png`;

  const links = new StorageLinks({
    get: (name: string) => (name === 'STORAGE_LINK_TTL_SECONDS' ? TTL : undefined),
    getOrThrow: (name: string) =>
      ({ ENCRYPTION_SECRET: 'qa-only-secret-for-storage-objects-0123456789', API_PUBLIC_URL: 'https://api.virtex.test/api/v1' })[name],
  } as unknown as ConfigService);

  /** A store holding one object per key, which records what it was asked for. */
  const storeWith = (objects: Record<string, string>) => {
    const asked: string[] = [];
    const storage = {
      asked,
      getStream: jest.fn(async (key: string): Promise<StoredFileStream> => {
        asked.push(key);
        if (!(key in objects)) throw new NotFoundException();
        return { stream: Readable.from(Buffer.from(objects[key])), fileSize: Buffer.byteLength(objects[key]), mimeType: 'application/octet-stream' };
      }),
      upload: jest.fn(),
      delete: jest.fn(),
    };
    return storage as unknown as StorageService & { asked: string[]; getStream: jest.Mock };
  };

  /** What the reply was told, header by header. */
  const replyRecorder = () => {
    const headers: Record<string, string> = {};
    const reply = {
      header(name: string, value: string) {
        headers[name.toLowerCase()] = value;
        return reply;
      },
    };
    return { reply: reply as unknown as HttpResponse, headers };
  };

  /** What a browser receives: the headers the reply was given, and those the file it returned carries. */
  const received = (file: StreamableFile, headers: Record<string, string>): Record<string, string> => {
    const own = file.getHeaders();
    return { ...headers, 'content-type': String(own.type), 'content-disposition': String(own.disposition), 'content-length': String(own.length) };
  };

  const requestFor = (url: string) => {
    const parsed = new URL(url);
    return {
      token: parsed.searchParams.get('key') ?? undefined,
      expires: parsed.searchParams.get('expires') ?? undefined,
      signature: parsed.searchParams.get('signature') ?? undefined,
    };
  };

  it('is reachable without a session: the signature is the credential', () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, StorageObjectsController.prototype.read)).toBe(true);
  });

  it('serves a picture inline, as the image type its key names, cacheable until the link expires', async () => {
    const storage = storeWith({ [LOGO]: 'PNGDATA' });
    const controller = new StorageObjectsController(links, storage);
    const { token, expires, signature } = requestFor(links.objectUrl(LOGO));
    const { reply, headers } = replyRecorder();

    const file = await controller.read(token, expires, signature, reply);
    const served = received(file, headers);

    expect(storage.asked).toEqual([LOGO]);
    expect(served['content-type']).toBe('image/png');
    // Named by the key's last segment, which the API generated.
    const name = LOGO.slice(LOGO.lastIndexOf('/') + 1);
    expect(served['content-disposition']).toBe(`inline; filename="${name}"; filename*=UTF-8''${name}`);
    expect(served['content-length']).toBe('7');
    expect(served['x-content-type-options']).toBe('nosniff');
    expect(served['content-security-policy']).toBe("default-src 'none'; sandbox");

    const maxAge = Number(/^private, max-age=(\d+), immutable$/.exec(served['cache-control'])?.[1]);
    const remaining = Number(expires) - Math.floor(Date.now() / 1000);
    expect(maxAge).toBeGreaterThan(TTL - 5);
    expect(maxAge).toBeLessThanOrEqual(remaining);
    expect(file.getStream()).toBeInstanceOf(Readable);
  });

  it('serves anything that is not a raster image as a download, whatever it is — a PDF included', async () => {
    const keys = ['svg', 'html', 'pdf', 'xml', 'js'].map((ext) => `documents/${ORG}/1780000000000-00112233445566778899aabbccddeeff.${ext}`);
    keys.push(`documents/${ORG}/1780000000000-00112233445566778899aabbccddeeff`);
    const storage = storeWith(Object.fromEntries(keys.map((key) => [key, '<svg onload="alert(1)"/>'])));
    const controller = new StorageObjectsController(links, storage);

    for (const key of keys) {
      const { token, expires, signature } = requestFor(links.objectUrl(key));
      const { reply, headers } = replyRecorder();
      const served = received(await controller.read(token, expires, signature, reply), headers);
      expect({ key, type: served['content-type'], disposition: served['content-disposition'].split(';')[0] }).toEqual({
        key,
        type: 'application/octet-stream',
        disposition: 'attachment',
      });
      expect(served['x-content-type-options']).toBe('nosniff');
      expect(served['content-security-policy']).toBe("default-src 'none'; sandbox");
    }
  });

  it('answers 404 for a link that is not one of ours, and asks the store for nothing', async () => {
    const storage = storeWith({ [LOGO]: 'PNGDATA' });
    const controller = new StorageObjectsController(links, storage);
    const { token, expires } = requestFor(links.objectUrl(LOGO));

    const attempts: Array<[unknown, unknown, unknown]> = [
      [token, expires, 'A'.repeat(43)],
      [token, expires, undefined],
      [token, undefined, undefined],
      [undefined, expires, 'A'.repeat(43)],
      [[token, token], expires, 'A'.repeat(43)],
      [Buffer.from('../../etc/passwd').toString('base64url'), expires, 'A'.repeat(43)],
    ];
    for (const [t, e, s] of attempts) {
      const error = await controller.read(t, e, s, replyRecorder().reply).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(NotFoundException);
      expect((error as { messageKey?: string }).messageKey).toBe('storage.file_not_available');
    }
    expect(storage.asked).toEqual([]);
  });

  it('answers 403 "expired" for one of ours past its expiry, and asks the store for nothing', async () => {
    const storage = storeWith({ [LOGO]: 'PNGDATA' });
    const controller = new StorageObjectsController(links, storage);
    const { token, expires, signature } = requestFor(links.objectUrl(LOGO, Date.now() - 3 * TTL * 1000));

    const error = await controller.read(token, expires, signature, replyRecorder().reply).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ForbiddenException);
    expect((error as { messageKey?: string }).messageKey).toBe('storage.link_expired');
    expect(storage.asked).toEqual([]);
  });

  it('answers 404 when a valid link names an object that is gone', async () => {
    const controller = new StorageObjectsController(links, storeWith({}));
    const { token, expires, signature } = requestFor(links.objectUrl(LOGO));
    await expect(controller.read(token, expires, signature, replyRecorder().reply)).rejects.toBeInstanceOf(NotFoundException);
  });
});
