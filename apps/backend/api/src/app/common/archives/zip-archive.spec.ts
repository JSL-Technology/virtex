import { ZipArchiveError, listZipEntries, openZipEntry } from './zip-archive';
import { zipOf } from './testing/zip-of';

const MB = 1024 * 1024;

async function unpack(archive: Buffer, maxBytes = MB): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of openZipEntry(archive, listZipEntries(archive)[0], maxBytes)) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

const faultOf = (error: unknown) => (error instanceof ZipArchiveError ? error.fault : error);

describe('ZIP archives: what is inside, one entry at a time', () => {
  it('reads an entry whole, with the day it was written', async () => {
    const archive = zipOf({ name: 'padron.csv', bytes: Buffer.from('año nuevo'), writtenOn: '2026-12-19' });
    expect(listZipEntries(archive)).toMatchObject([{ name: 'padron.csv', modifiedOn: '2026-12-19', unpackedBytes: 10 }]);
    await expect(unpack(archive)).resolves.toBe('año nuevo');
  });

  it('leaves out folders and the copies macOS adds, and says a day it does not know is unknown', () => {
    const archive = zipOf(
      { name: 'carpeta/', bytes: Buffer.alloc(0) },
      { name: '__MACOSX/._padron.csv', bytes: Buffer.from('x') },
      { name: 'padron.csv', bytes: Buffer.from('x') },
    );
    expect(listZipEntries(archive)).toMatchObject([{ name: 'padron.csv', modifiedOn: null }]);
  });

  it.each([
    ['is not a ZIP', Buffer.from('RNC,RAZÓN SOCIAL'.repeat(3)), 'not_an_archive'],
    ['is empty', Buffer.alloc(0), 'not_an_archive'],
    ['is cut before its directory', zipOf({ name: 'a.csv', bytes: Buffer.from('hola') }).subarray(0, 40), 'corrupt'],
    ['is protected with a password', zipOf({ name: 'a.csv', bytes: Buffer.from('hola'), encrypted: true }), 'encrypted'],
  ])('refuses one that %s', (_, archive, fault) => {
    expect(() => listZipEntries(archive)).toThrow(expect.objectContaining({ fault }));
  });

  it('stops counting where the limit is, whatever size the archive declares', async () => {
    const bytes = Buffer.alloc(3 * MB, 0x41);
    expect(() => openZipEntry(zipOf({ name: 'a', bytes }), listZipEntries(zipOf({ name: 'a', bytes }))[0], MB)).toThrow(
      expect.objectContaining({ fault: 'unpacks_too_large' }),
    );
    const lying = zipOf({ name: 'a', bytes, declaredBytes: 10 });
    await expect(unpack(lying).catch(faultOf)).resolves.toBe('unpacks_too_large');
  });

  it('refuses bytes that are not the ones the archive says', async () => {
    await expect(unpack(zipOf({ name: 'a', bytes: Buffer.from('hola'), checksum: 1 })).catch(faultOf)).resolves.toBe('corrupt');
    const damaged = zipOf({ name: 'a', bytes: Buffer.from('hola'.repeat(500)) });
    damaged.fill(0xff, 40, 46);
    await expect(unpack(damaged).catch(faultOf)).resolves.toBe('corrupt');
  });
});
