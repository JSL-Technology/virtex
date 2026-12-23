import { Readable, Transform, TransformCallback, pipeline } from 'node:stream';
import { crc32, createInflateRaw } from 'node:zlib';

/**
 * Reading what is inside a ZIP, one entry at a time and never whole.
 *
 * An archive is hostile until proven otherwise: the size it declares is a claim, so what comes out
 * is counted as it comes out, and the checksum it carries is compared with what was read. Nothing is
 * written to disk, and an entry's name is only ever a label.
 */

/** Why an archive cannot be read. */
export type ZipFault = 'not_an_archive' | 'encrypted' | 'too_many_entries' | 'unpacks_too_large' | 'corrupt';

export class ZipArchiveError extends Error {
  constructor(readonly fault: ZipFault) {
    super(`The archive cannot be read: ${fault}.`);
    this.name = 'ZipArchiveError';
  }
}

export interface ZipEntry {
  readonly name: string;
  /** The calendar day the entry says it was last written, or null where it says none. */
  readonly modifiedOn: string | null;
  readonly packedBytes: number;
  /** As the archive declares it: a bound to refuse by, not a size to trust. */
  readonly unpackedBytes: number;
  readonly checksum: number;
  readonly method: number;
  readonly headerOffset: number;
}

const STORED = 0;
const DEFLATED = 8;

/** The files of an archive, without its folders nor the copies macOS adds beside each file. */
export function listZipEntries(archive: Buffer, maxEntries = 1000): ZipEntry[] {
  if (archive.length < 22 || archive.readUInt32LE(0) !== 0x04034b50) throw new ZipArchiveError('not_an_archive');
  const end = endOfDirectory(archive);
  const count = archive.readUInt16LE(end + 10);
  let offset = archive.readUInt32LE(end + 16);
  // ZIP64 is for archives past 4 GB or 65,534 entries: none of either is read here.
  if (count === 0xffff || offset === 0xffffffff || count > maxEntries) throw new ZipArchiveError('too_many_entries');

  const entries: ZipEntry[] = [];
  for (let index = 0; index < count; index++) {
    if (offset + 46 > archive.length || archive.readUInt32LE(offset) !== 0x02014b50) throw new ZipArchiveError('corrupt');
    const nameLength = archive.readUInt16LE(offset + 28);
    const next = offset + 46 + nameLength + archive.readUInt16LE(offset + 30) + archive.readUInt16LE(offset + 32);
    if (next > archive.length) throw new ZipArchiveError('corrupt');
    if (archive.readUInt16LE(offset + 8) & 0x0001) throw new ZipArchiveError('encrypted');
    const name = archive.toString('utf8', offset + 46, offset + 46 + nameLength);
    if (!name.endsWith('/') && !name.startsWith('__MACOSX/')) {
      entries.push({
        name,
        modifiedOn: dosDay(archive.readUInt16LE(offset + 14)),
        packedBytes: archive.readUInt32LE(offset + 20),
        unpackedBytes: archive.readUInt32LE(offset + 24),
        checksum: archive.readUInt32LE(offset + 16),
        method: archive.readUInt16LE(offset + 10),
        headerOffset: archive.readUInt32LE(offset + 42),
      });
    }
    offset = next;
  }
  return entries;
}

/**
 * An entry's bytes as they are unpacked. The stream fails with a `ZipArchiveError` the moment they
 * pass `maxBytes`, and at the end if they are not the ones the archive says.
 */
export function openZipEntry(archive: Buffer, entry: ZipEntry, maxBytes: number): Readable {
  if (entry.unpackedBytes > maxBytes) throw new ZipArchiveError('unpacks_too_large');
  const header = entry.headerOffset;
  if (header + 30 > archive.length || archive.readUInt32LE(header) !== 0x04034b50) throw new ZipArchiveError('corrupt');
  const start = header + 30 + archive.readUInt16LE(header + 26) + archive.readUInt16LE(header + 28);
  const packed = archive.subarray(start, start + entry.packedBytes);
  if (packed.length !== entry.packedBytes) throw new ZipArchiveError('corrupt');

  const checked = new CheckedBytes(entry, maxBytes);
  // `pipeline` destroys every stream of the chain when one fails, the reader's end included.
  if (entry.method === STORED) {
    pipeline(Readable.from([packed], { objectMode: false }), checked, () => undefined);
  } else if (entry.method === DEFLATED) {
    const inflate = createInflateRaw();
    inflate.once('error', () => checked.destroy(new ZipArchiveError('corrupt')));
    pipeline(Readable.from([packed], { objectMode: false }), inflate, checked, () => undefined);
  } else {
    throw new ZipArchiveError('corrupt');
  }
  return checked;
}

/** Counts and checks what passes through it. */
class CheckedBytes extends Transform {
  private unpacked = 0;
  private sum = 0;

  constructor(
    private readonly entry: ZipEntry,
    private readonly maxBytes: number,
  ) {
    super();
  }

  override _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback): void {
    this.unpacked += chunk.length;
    if (this.unpacked > this.maxBytes) return done(new ZipArchiveError('unpacks_too_large'));
    this.sum = crc32(chunk, this.sum);
    done(null, chunk);
  }

  override _flush(done: TransformCallback): void {
    const whole = this.unpacked === this.entry.unpackedBytes && this.sum === this.entry.checksum;
    done(whole ? null : new ZipArchiveError('corrupt'));
  }
}

function endOfDirectory(archive: Buffer): number {
  // 22 bytes of record and a comment of up to 65,535, at the very end.
  const lowest = Math.max(0, archive.length - 22 - 0xffff);
  for (let offset = archive.length - 22; offset >= lowest; offset--) {
    if (archive.readUInt32LE(offset) === 0x06054b50) return offset;
  }
  throw new ZipArchiveError('corrupt');
}

/** MS-DOS dates count from 1980; month or day zero means the writer recorded none. */
function dosDay(packed: number): string | null {
  const day = packed & 0x1f;
  const month = (packed >> 5) & 0x0f;
  const year = 1980 + (packed >> 9);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (month < 1 || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
