import { crc32, deflateRawSync } from 'node:zlib';

/** One file as a test puts it in an archive. `declaredBytes` and `checksum` let a test lie about it. */
export interface ZippedFile {
  readonly name: string;
  readonly bytes: Buffer;
  /** `YYYY-MM-DD`; the day the entry says it was written. */
  readonly writtenOn?: string;
  readonly declaredBytes?: number;
  readonly checksum?: number;
  readonly encrypted?: boolean;
}

/** A ZIP, written the way a common archiver writes one: deflated entries and a central directory. */
export function zipOf(...files: readonly ZippedFile[]): Buffer {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8');
    const packed = deflateRawSync(file.bytes, { level: 6 });
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(file.encrypted ? 1 : 0, 2);
    common.writeUInt16LE(8, 4);
    common.writeUInt16LE(dosDay(file.writtenOn), 8);
    common.writeUInt32LE(file.checksum ?? crc32(file.bytes), 10);
    common.writeUInt32LE(packed.length, 14);
    common.writeUInt32LE(file.declaredBytes ?? file.bytes.length, 18);
    common.writeUInt16LE(name.length, 22);
    const local = Buffer.concat([signature(0x04034b50), common, name, packed]);
    const entry = Buffer.alloc(14);
    entry.writeUInt32LE(offset, 10);
    directory.push(Buffer.concat([signature(0x02014b50), Buffer.from([20, 0]), common, entry, name]));
    parts.push(local);
    offset += local.length;
  }
  const central = Buffer.concat(directory);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(files.length, 4);
  end.writeUInt16LE(files.length, 6);
  end.writeUInt32LE(central.length, 8);
  end.writeUInt32LE(offset, 12);
  return Buffer.concat([...parts, central, signature(0x06054b50), end]);
}

function signature(value: number): Buffer {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
}

function dosDay(day?: string): number {
  if (!day) return 0;
  const [year, month, date] = day.split('-').map(Number);
  return ((year - 1980) << 9) | (month << 5) | date;
}
