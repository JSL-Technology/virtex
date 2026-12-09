import sharp from 'sharp';
import * as forge from 'node-forge';
import { generateKeyPairSync } from 'node:crypto';
import { crc32 } from 'node:zlib';

/**
 * Files of every kind the upload policy judges, built in memory: what a test sends instead of a
 * fixture it would have to trust. Each is the smallest file that has the structure the detector
 * reads — a ZIP's central directory, a compound document's sector tables — written by the same
 * rules a real one follows.
 */

export const samplePdf = (): Buffer =>
  Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');

export interface SampleImage {
  width?: number;
  height?: number;
  /** Alpha below 1 makes every pixel partly transparent. */
  alpha?: number;
}

export const samplePng = ({ width = 16, height = 16, alpha = 1 }: SampleImage = {}): Promise<Buffer> =>
  sharp({ create: { width, height, channels: 4, background: { r: 200, g: 40, b: 40, alpha } } })
    .png()
    .toBuffer();

/**
 * A JPEG as a phone writes one: an EXIF block with a camera name and, when asked, a GPS position,
 * and an orientation tag that says how to turn the pixels.
 */
export const sampleJpeg = async ({
  width = 40,
  height = 20,
  orientation,
  gps = false,
}: { width?: number; height?: number; orientation?: number; gps?: boolean } = {}): Promise<Buffer> =>
  sharp({ create: { width, height, channels: 3, background: { r: 20, g: 120, b: 200 } } })
    .withMetadata({
      ...(orientation ? { orientation } : {}),
      exif: {
        IFD0: { Make: 'QA-Camera', Model: 'QA-Phone' },
        ...(gps ? { IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '18/1 28/1 0/1', GPSLongitudeRef: 'W', GPSLongitude: '69/1 56/1 0/1' } } : {}),
      },
    })
    .jpeg()
    .toBuffer();

export const sampleWebp = (): Promise<Buffer> =>
  sharp({ create: { width: 12, height: 12, channels: 3, background: { r: 0, g: 160, b: 80 } } })
    .webp()
    .toBuffer();

/** An image that starts like a PNG and is nothing after its signature. */
export const brokenPng = (): Buffer => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);

/** The start of a HEIC file: an `ftyp` box with the `heic` brand. */
export const sampleHeic = (): Buffer => {
  const box = Buffer.alloc(24);
  box.writeUInt32BE(24, 0);
  box.write('ftypheic', 4, 'latin1');
  box.writeUInt32BE(0, 12);
  box.write('mif1heic', 16, 'latin1');
  return Buffer.concat([box, Buffer.alloc(64)]);
};

export const sampleXml = (root = 'ECF'): Buffer =>
  Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>\n<${root}><Encabezado><Version>1.0</Version></Encabezado></${root}>\n`);

export const sampleHtml = (): Buffer =>
  Buffer.from('<!doctype html><html><body><script>alert(document.domain)</script></body></html>');

export const sampleSvg = (): Buffer =>
  Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(document.domain)"><circle r="4"/></svg>');

export const sampleCsv = (text = 'date,description,amount\n2026-01-02,QA-Deposit,100.00\n'): Buffer => Buffer.from(text);

/** A GIF, an AVIF and a TIFF, as the image library writes them. */
export const sampleGif = (): Promise<Buffer> => sharp({ create: { width: 8, height: 8, channels: 3, background: '#336699' } }).gif().toBuffer();
export const sampleAvif = (): Promise<Buffer> => sharp({ create: { width: 8, height: 8, channels: 3, background: '#336699' } }).avif().toBuffer();
export const sampleTiff = (): Promise<Buffer> => sharp({ create: { width: 8, height: 8, channels: 3, background: '#336699' } }).tiff().toBuffer();

/** An electronic-invoice signing certificate as an authority hands one out: a PKCS#12 under a password. */
export function samplePkcs12(password = 'QA-clave'): Buffer {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = forge.pki.privateKeyFromPem(privateKey.export({ type: 'pkcs8', format: 'pem' }).toString());
  const certificate = forge.pki.createCertificate();
  certificate.publicKey = forge.pki.publicKeyFromPem(publicKey.export({ type: 'spki', format: 'pem' }).toString());
  certificate.serialNumber = '01';
  certificate.validity.notBefore = new Date('2026-01-01T00:00:00Z');
  certificate.validity.notAfter = new Date('2030-01-01T00:00:00Z');
  const subject = [{ name: 'commonName', value: 'QA-Firma' }];
  certificate.setSubject(subject);
  certificate.setIssuer(subject);
  certificate.sign(key, forge.md.sha256.create());
  const asn1 = forge.pkcs12.toPkcs12Asn1(key, [certificate], password, { algorithm: '3des' });
  return Buffer.from(forge.asn1.toDer(asn1).getBytes(), 'binary');
}

/** A Windows executable's first bytes: the DOS header, pointing at the PE header that follows it. */
export const sampleExe = (): Buffer => {
  const dosHeader = Buffer.alloc(64);
  dosHeader.write('MZ', 0, 'latin1');
  dosHeader.writeUInt16LE(0x90, 2);
  dosHeader.writeUInt16LE(3, 4);
  dosHeader.writeUInt16LE(0xffff, 12);
  dosHeader.writeUInt32LE(64, 0x3c);
  const peHeader = Buffer.alloc(24);
  peHeader.write('PE\u0000\u0000', 0, 'latin1');
  peHeader.writeUInt16LE(0x8664, 4);
  return Buffer.concat([dosHeader, peHeader]);
};

// ── ZIP: office documents of the 2007+ kind, and OpenDocument ────────────────────────────────────

export interface ZipEntry {
  name: string;
  data: Buffer | string;
  /** What the directory says the entry unpacks to, when a test needs it to lie. */
  declaredSize?: number;
}

/** A ZIP of stored (uncompressed) entries, every one marked encrypted when asked. */
export function zipFile(entries: ZipEntry[], { encrypted = false }: { encrypted?: boolean } = {}): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = typeof entry.data === 'string' ? Buffer.from(entry.data, 'utf8') : entry.data;
    const checksum = crc32(data);
    const flags = encrypted ? 0x0001 : 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(entry.declaredSize ?? data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const CONTENT_TYPES = '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>';

export const sampleDocx = (extra: ZipEntry[] = []): Buffer =>
  zipFile([
    { name: '[Content_Types].xml', data: CONTENT_TYPES },
    { name: 'word/document.xml', data: '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>' },
    ...extra,
  ]);

/** A Word document with a VBA project: what a `.docm` is. */
export const sampleDocm = (): Buffer => sampleDocx([{ name: 'word/vbaProject.bin', data: Buffer.alloc(32, 1) }]);

export const sampleXlsx = (extra: ZipEntry[] = []): Buffer =>
  zipFile([
    { name: '[Content_Types].xml', data: CONTENT_TYPES },
    { name: 'xl/workbook.xml', data: '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"/>' },
    ...extra,
  ]);

/** A workbook with an Excel 4.0 macro sheet: macros without any VBA. */
export const sampleXlsxWithMacroSheet = (): Buffer => sampleXlsx([{ name: 'xl/macrosheets/sheet1.xml', data: '<xm:macrosheet/>' }]);

export const sampleOdt = (): Buffer =>
  zipFile([
    { name: 'mimetype', data: 'application/vnd.oasis.opendocument.text' },
    { name: 'content.xml', data: '<office:document-content/>' },
  ]);

export const samplePptx = (): Buffer =>
  zipFile([
    { name: '[Content_Types].xml', data: CONTENT_TYPES },
    { name: 'ppt/presentation.xml', data: '<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>' },
  ]);

export const sampleOds = (extra: ZipEntry[] = []): Buffer =>
  zipFile([
    { name: 'mimetype', data: 'application/vnd.oasis.opendocument.spreadsheet' },
    { name: 'content.xml', data: '<office:document-content/>' },
    ...extra,
  ]);

export const sampleZipArchive = (): Buffer => zipFile([{ name: 'notes.txt', data: 'QA-archive' }]);

// ── Compound documents: Office 97–2003 ──────────────────────────────────────────────────────────

const SECTOR = 512;
const MINI_SECTOR = 64;
const MINI_CUTOFF = 4096;
const END_OF_CHAIN = 0xfffffffe;
const FREE = 0xffffffff;
const FAT_SECTOR = 0xfffffffd;

export interface CompoundEntrySpec {
  name: string;
  /** A storage (a folder: `Macros`, `_VBA_PROJECT_CUR`) or a stream with its bytes. */
  storage?: boolean;
  data?: Buffer;
}

/**
 * A compound document (version 3, 512-byte sectors) holding these entries under its root. A
 * stream shorter than 4096 bytes goes to the mini stream, as the format requires; a longer one gets
 * sectors of its own. One FAT sector: up to 128 sectors, which is all a test needs.
 */
export function compoundFile(entries: CompoundEntrySpec[]): Buffer {
  const sectors: Buffer[] = [Buffer.alloc(SECTOR)];
  const fat: number[] = [FAT_SECTOR];
  const allocate = (bytes: Buffer): number => {
    const count = Math.max(1, Math.ceil(bytes.length / SECTOR));
    const start = sectors.length;
    for (let index = 0; index < count; index++) {
      const sector = Buffer.alloc(SECTOR);
      bytes.copy(sector, 0, index * SECTOR, Math.min(bytes.length, (index + 1) * SECTOR));
      sectors.push(sector);
      fat[start + index] = index === count - 1 ? END_OF_CHAIN : start + index + 1;
    }
    return start;
  };

  const mini: Buffer[] = [];
  const miniFat: number[] = [];
  const placed = entries.map((entry) => {
    if (entry.storage || !entry.data) return { start: END_OF_CHAIN, size: 0 };
    if (entry.data.length >= MINI_CUTOFF) return { start: allocate(entry.data), size: entry.data.length };
    const count = Math.max(1, Math.ceil(entry.data.length / MINI_SECTOR));
    const start = mini.length;
    for (let index = 0; index < count; index++) {
      const sector = Buffer.alloc(MINI_SECTOR);
      entry.data.copy(sector, 0, index * MINI_SECTOR, Math.min(entry.data.length, (index + 1) * MINI_SECTOR));
      mini.push(sector);
      miniFat[start + index] = index === count - 1 ? END_OF_CHAIN : start + index + 1;
    }
    return { start, size: entry.data.length };
  });
  const miniStream = Buffer.concat(mini);
  const rootStart = mini.length ? allocate(miniStream) : END_OF_CHAIN;
  const miniFatStart = mini.length ? allocate(words(miniFat, Math.ceil(miniFat.length / 128) * 128)) : END_OF_CHAIN;

  const directory: Buffer[] = [
    directoryEntry('Root Entry', 5, rootStart, miniStream.length, entries.length ? 1 : FREE, FREE),
    ...entries.map((entry, index) =>
      directoryEntry(entry.name, entry.storage ? 1 : 2, placed[index].start, placed[index].size, FREE, index + 2 <= entries.length ? index + 2 : FREE),
    ),
  ];
  while (directory.length % (SECTOR / 128)) directory.push(Buffer.alloc(128));
  const directoryStart = allocate(Buffer.concat(directory));

  if (sectors.length > 128) throw new Error('A sample compound file holds at most 128 sectors.');
  sectors[0] = words(fat, 128);

  const header = Buffer.alloc(SECTOR);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(header, 0);
  header.writeUInt16LE(0x003e, 0x18);
  header.writeUInt16LE(0x0003, 0x1a);
  header.writeUInt16LE(0xfffe, 0x1c);
  header.writeUInt16LE(9, 0x1e);
  header.writeUInt16LE(6, 0x20);
  header.writeUInt32LE(1, 0x2c);
  header.writeUInt32LE(directoryStart, 0x30);
  header.writeUInt32LE(MINI_CUTOFF, 0x38);
  header.writeUInt32LE(miniFatStart, 0x3c);
  header.writeUInt32LE(mini.length ? Math.ceil(miniFat.length / 128) : 0, 0x40);
  header.writeUInt32LE(END_OF_CHAIN, 0x44);
  header.writeUInt32LE(0, 0x48);
  header.writeUInt32LE(0, 0x4c);
  for (let index = 1; index < 109; index++) header.writeUInt32LE(FREE, 0x4c + index * 4);
  return Buffer.concat([header, ...sectors]);
}

function directoryEntry(name: string, type: number, start: number, size: number, child: number, right: number): Buffer {
  const entry = Buffer.alloc(128);
  const encoded = Buffer.from(`${name}\u0000`, 'utf16le');
  encoded.copy(entry, 0, 0, Math.min(encoded.length, 64));
  entry.writeUInt16LE(Math.min(encoded.length, 64), 0x40);
  entry.writeUInt8(type, 0x42);
  entry.writeUInt8(1, 0x43);
  entry.writeUInt32LE(FREE, 0x44);
  entry.writeUInt32LE(right, 0x48);
  entry.writeUInt32LE(child, 0x4c);
  entry.writeUInt32LE(start, 0x74);
  entry.writeUInt32LE(size, 0x78);
  return entry;
}

function words(values: number[], count: number): Buffer {
  const buffer = Buffer.alloc(count * 4, 0xff);
  values.forEach((value, index) => buffer.writeUInt32LE(value >>> 0, index * 4));
  return buffer;
}

/** Word's File Information Block, with `fEncrypted` set when asked. `size` decides mini stream or not. */
export function wordStream({ encrypted = false, size = 512 }: { encrypted?: boolean; size?: number } = {}): Buffer {
  const stream = Buffer.alloc(size);
  stream.writeUInt16LE(0xa5ec, 0);
  stream.writeUInt16LE(encrypted ? 0x0100 : 0, 0x0a);
  return stream;
}

/** A workbook stream: its BOF record, then FILEPASS when protected (or another record when not). */
export function workbookStream({ encrypted = false, size = 512 }: { encrypted?: boolean; size?: number } = {}): Buffer {
  const stream = Buffer.alloc(size);
  stream.writeUInt16LE(0x0809, 0);
  stream.writeUInt16LE(16, 2);
  stream.writeUInt16LE(encrypted ? 0x002f : 0x00e1, 20);
  stream.writeUInt16LE(2, 22);
  return stream;
}

export const sampleDoc = (options: { encrypted?: boolean; size?: number } = {}): Buffer =>
  compoundFile([{ name: 'WordDocument', data: wordStream(options) }]);

export const sampleXls = (options: { encrypted?: boolean; size?: number } = {}): Buffer =>
  compoundFile([{ name: 'Workbook', data: workbookStream(options) }]);

export const sampleXlsWithVba = (): Buffer =>
  compoundFile([{ name: 'Workbook', data: workbookStream() }, { name: '_VBA_PROJECT_CUR', storage: true }]);

/** A password-protected document of the 2007+ kind, as Office writes one: a compound file around it. */
export const sampleEncryptedOoxml = (): Buffer =>
  compoundFile([
    { name: 'EncryptionInfo', data: Buffer.alloc(200, 4) },
    { name: 'EncryptedPackage', data: Buffer.alloc(300, 9) },
  ]);

export const samplePpt = (): Buffer => compoundFile([{ name: 'PowerPoint Document', data: Buffer.alloc(256, 3) }]);

/** An Outlook message: a compound document that is no office document. */
export const sampleMsg = (): Buffer => compoundFile([{ name: '__properties_version1.0', data: Buffer.alloc(64, 2) }]);
