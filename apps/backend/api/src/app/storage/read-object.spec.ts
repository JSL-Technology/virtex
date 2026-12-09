import { Readable } from 'stream';
import { readStoredObject } from './read-object';
import type { StorageService } from './storage.service';

/** A stored object read whole into memory — bounded by what the driver says and by what arrives. */
describe('readStoredObject', () => {
  const storeOf = (chunks: Array<Buffer | Uint8Array | string>, reportedSize: number) => {
    const stream = Readable.from(chunks);
    const destroy = jest.spyOn(stream, 'destroy');
    const storage = { getStream: jest.fn(async () => ({ stream, fileSize: reportedSize, mimeType: 'image/png' })) } as unknown as StorageService;
    return { storage, stream, destroy };
  };

  it('returns the bytes, whatever the chunks they arrive in', async () => {
    const { storage } = storeOf([Buffer.from('ab'), new Uint8Array([99, 100]), 'ef'], 6);
    await expect(readStoredObject(storage, 'logos/k', 10)).resolves.toEqual(Buffer.from('abcdef'));
  });

  it('refuses an object the driver reports as too large, before reading a byte', async () => {
    const { storage, stream, destroy } = storeOf([Buffer.alloc(4)], 11);
    await expect(readStoredObject(storage, 'logos/k', 10)).rejects.toThrow('11 bytes, over the 10');
    expect(destroy).toHaveBeenCalled();
    expect(stream.readableDidRead).toBe(false);
  });

  it('stops reading an object that turns out larger than reported', async () => {
    const { storage, destroy } = storeOf([Buffer.alloc(6), Buffer.alloc(6), Buffer.alloc(6)], 4);
    await expect(readStoredObject(storage, 'logos/k', 10)).rejects.toThrow('over the 10 bytes');
    expect(destroy).toHaveBeenCalled();
  });

  it('reads an object exactly at the limit', async () => {
    const { storage } = storeOf([Buffer.alloc(5, 1), Buffer.alloc(5, 2)], 10);
    expect((await readStoredObject(storage, 'logos/k', 10)).length).toBe(10);
  });
});
