/**
 * What a file IS, decided by reading its bytes.
 *
 * The declared type is the sender's opinion and the name's extension is a label; neither is
 * evidence. Every check here reads structure, not names: the signature at offset 0, a ZIP's central
 * directory, a compound document's directory, an ISO media file's brands, an XML document's root.
 *
 * Nothing is decompressed or executed. A ZIP is read from its central directory; an Office file of
 * the 97–2003 kind from its sector tables, with every chain bounded so a malformed file cannot loop.
 */

/** Every kind of content any purpose accepts, with the type and extension it is stored under. */
export const CONTENT_KINDS = {
  pdf: { mimeType: 'application/pdf', extension: 'pdf', label: 'PDF' },
  jpeg: { mimeType: 'image/jpeg', extension: 'jpg', label: 'JPG' },
  png: { mimeType: 'image/png', extension: 'png', label: 'PNG' },
  gif: { mimeType: 'image/gif', extension: 'gif', label: 'GIF' },
  webp: { mimeType: 'image/webp', extension: 'webp', label: 'WebP' },
  tiff: { mimeType: 'image/tiff', extension: 'tif', label: 'TIFF' },
  heic: { mimeType: 'image/heic', extension: 'heic', label: 'HEIC' },
  avif: { mimeType: 'image/avif', extension: 'avif', label: 'AVIF' },
  docx: {
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    extension: 'docx',
    label: 'DOCX',
  },
  xlsx: { mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', extension: 'xlsx', label: 'XLSX' },
  pptx: {
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    extension: 'pptx',
    label: 'PPTX',
  },
  odt: { mimeType: 'application/vnd.oasis.opendocument.text', extension: 'odt', label: 'ODT' },
  ods: { mimeType: 'application/vnd.oasis.opendocument.spreadsheet', extension: 'ods', label: 'ODS' },
  odp: { mimeType: 'application/vnd.oasis.opendocument.presentation', extension: 'odp', label: 'ODP' },
  doc: { mimeType: 'application/msword', extension: 'doc', label: 'DOC' },
  xls: { mimeType: 'application/vnd.ms-excel', extension: 'xls', label: 'XLS' },
  ppt: { mimeType: 'application/vnd.ms-powerpoint', extension: 'ppt', label: 'PPT' },
  csv: { mimeType: 'text/csv', extension: 'csv', label: 'CSV' },
  txt: { mimeType: 'text/plain', extension: 'txt', label: 'TXT' },
  xml: { mimeType: 'application/xml', extension: 'xml', label: 'XML' },
  ofx: { mimeType: 'application/x-ofx', extension: 'ofx', label: 'OFX' },
  pkcs12: { mimeType: 'application/x-pkcs12', extension: 'p12', label: 'P12 / PFX' },
  // Never what `detectContent` answers: it calls a plain archive one, and refuses it. Only a purpose
  // whose reader opens archives entry by entry takes it (`UploadInspector`).
  zip: { mimeType: 'application/zip', extension: 'zip', label: 'ZIP' },
} as const;

export type ContentKind = keyof typeof CONTENT_KINDS;

export const RASTER_IMAGE_KINDS: readonly ContentKind[] = ['jpeg', 'png', 'gif', 'webp', 'tiff', 'heic', 'avif'];

/**
 * Why a file is not any accepted kind.
 *
 *  - `unknown`: no structure this module recognises — an executable, a video, an archive's contents.
 *  - `markup`: HTML, SVG, a text a browser would take for a page, or XML that carries a DTD,
 *    entities or a stylesheet: content a browser or an XML parser would act on.
 *  - `archive`: a ZIP that is not an office document.
 *  - `macros`: an office document that carries VBA, Excel 4.0 macro sheets or ActiveX controls.
 *  - `encrypted`: a password-protected office document, which nothing — including a malware scan —
 *    can read.
 *  - `oversized`: an archive that declares more uncompressed content than any document needs.
 */
export type RefusalReason = 'unknown' | 'markup' | 'archive' | 'macros' | 'encrypted' | 'oversized';

export type Detection = { readonly kind: ContentKind } | { readonly refused: RefusalReason };

/** The uncompressed size an office document may declare: a bound on what a parser will inflate. */
export const MAX_UNPACKED_BYTES = 256 * 1024 * 1024;
/** Entries in an office document's ZIP directory. A large workbook has a few hundred. */
const MAX_ZIP_ENTRIES = 20_000;

/**
 * Detect what `buffer` holds. `fileName` decides only between kinds the bytes cannot tell apart:
 * a `.csv` and a `.txt` are both text.
 */
export function detectContent(buffer: Buffer, fileName: string): Detection {
  if (buffer.length === 0) return { refused: 'unknown' };

  if (startsWith(buffer, '%PDF-')) return { kind: 'pdf' };
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return { kind: 'jpeg' };
  if (startsWithBytes(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { kind: 'png' };
  if (startsWith(buffer, 'GIF87a') || startsWith(buffer, 'GIF89a')) return { kind: 'gif' };
  if (startsWith(buffer, 'RIFF') && buffer.length >= 12 && buffer.toString('latin1', 8, 12) === 'WEBP') return { kind: 'webp' };
  if (startsWithBytes(buffer, [0x49, 0x49, 0x2a, 0x00]) || startsWithBytes(buffer, [0x4d, 0x4d, 0x00, 0x2a])) return { kind: 'tiff' };

  const isoMedia = isoMediaKind(buffer);
  if (isoMedia) return isoMedia;

  if (startsWithBytes(buffer, [0x50, 0x4b, 0x03, 0x04])) return zipKind(buffer);
  if (startsWithBytes(buffer, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return compoundDocumentKind(buffer);
  if (isPkcs12(buffer)) return { kind: 'pkcs12' };

  if (!isText(buffer)) return { refused: 'unknown' };
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
  const start = text.trimStart();
  if (start.startsWith('<')) return markupKind(text);
  if (/^OFXHEADER\s*:/.test(start)) return { kind: 'ofx' };
  return { kind: /\.(csv|tsv)$/i.test(fileName.trim()) ? 'csv' : 'txt' };
}

// ── Images in ISO media containers (HEIC, AVIF) ─────────────────────────────────────────────────

const AVIF_BRANDS = new Set(['avif', 'avis']);
const HEIC_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1']);

/** An `ftyp` box names the file's brands. A HEIF still image, or AVIF; video brands are not images. */
function isoMediaKind(buffer: Buffer): Detection | null {
  if (buffer.length < 16 || buffer.toString('latin1', 4, 8) !== 'ftyp') return null;
  const boxSize = buffer.readUInt32BE(0);
  if (boxSize < 16 || boxSize > buffer.length || boxSize > 4096) return { refused: 'unknown' };
  const brands = new Set<string>([buffer.toString('latin1', 8, 12)]);
  for (let offset = 16; offset + 4 <= boxSize; offset += 4) brands.add(buffer.toString('latin1', offset, offset + 4));
  if ([...brands].some((brand) => AVIF_BRANDS.has(brand))) return { kind: 'avif' };
  if ([...brands].some((brand) => HEIC_BRANDS.has(brand))) return { kind: 'heic' };
  return { refused: 'unknown' };
}

// ── ZIP: office documents ───────────────────────────────────────────────────────────────────────

interface ZipDirectory {
  names: string[];
  unpackedBytes: number;
  encrypted: boolean;
}

/** OOXML and OpenDocument files are ZIPs; anything else in a ZIP is an archive, and refused. */
function zipKind(buffer: Buffer): Detection {
  const directory = readZipDirectory(buffer);
  if (!directory) return { refused: 'unknown' };
  if (directory.encrypted) return { refused: 'encrypted' };
  if (directory.unpackedBytes > MAX_UNPACKED_BYTES) return { refused: 'oversized' };

  const names = new Set(directory.names);
  const lower = directory.names.map((name) => name.toLowerCase());

  if (names.has('[Content_Types].xml')) {
    const macros = lower.some(
      (name) => name.endsWith('vbaproject.bin') || name.endsWith('vbadata.xml') || name.startsWith('xl/macrosheets/') || name.includes('/activex/'),
    );
    const kind: ContentKind | null = names.has('word/document.xml')
      ? 'docx'
      : names.has('xl/workbook.xml')
        ? 'xlsx'
        : names.has('ppt/presentation.xml')
          ? 'pptx'
          : null;
    if (!kind) return { refused: 'archive' };
    return macros ? { refused: 'macros' } : { kind };
  }

  if (names.has('mimetype')) {
    const kind = openDocumentKind(openDocumentMimeType(buffer));
    if (!kind) return { refused: 'archive' };
    // Basic macros and scripts live in their own folders of the package.
    const macros = directory.names.some((name) => name.startsWith('Basic/') || name.startsWith('Scripts/'));
    return macros ? { refused: 'macros' } : { kind };
  }

  return { refused: 'archive' };
}

function openDocumentKind(mimeType: string | null): ContentKind | null {
  switch (mimeType) {
    case 'application/vnd.oasis.opendocument.text':
      return 'odt';
    case 'application/vnd.oasis.opendocument.spreadsheet':
      return 'ods';
    case 'application/vnd.oasis.opendocument.presentation':
      return 'odp';
    default:
      return null;
  }
}

/**
 * The `mimetype` an OpenDocument package declares. The format requires it to be the first entry,
 * stored uncompressed, so it is read straight from the first local header.
 */
function openDocumentMimeType(buffer: Buffer): string | null {
  if (buffer.length < 30 || buffer.readUInt32LE(0) !== 0x04034b50) return null;
  const method = buffer.readUInt16LE(8);
  const size = buffer.readUInt32LE(18);
  const nameLength = buffer.readUInt16LE(26);
  const extraLength = buffer.readUInt16LE(28);
  const nameEnd = 30 + nameLength;
  if (method !== 0 || size > 100 || nameEnd + extraLength + size > buffer.length) return null;
  if (buffer.toString('latin1', 30, nameEnd) !== 'mimetype') return null;
  const dataStart = nameEnd + extraLength;
  return buffer.toString('latin1', dataStart, dataStart + size);
}

/** The central directory: every entry's name, the declared uncompressed total, and whether any is encrypted. */
function readZipDirectory(buffer: Buffer): ZipDirectory | null {
  const end = findEndOfCentralDirectory(buffer);
  if (end < 0) return null;

  let entries = buffer.readUInt16LE(end + 10);
  let directorySize = buffer.readUInt32LE(end + 12);
  let directoryOffset = buffer.readUInt32LE(end + 16);

  if (entries === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    const zip64 = readZip64End(buffer, end);
    if (!zip64) return null;
    ({ entries, directorySize, directoryOffset } = zip64);
  }
  if (entries > MAX_ZIP_ENTRIES || directoryOffset + directorySize > buffer.length) return null;

  const names: string[] = [];
  let unpackedBytes = 0;
  let encrypted = false;
  let offset = directoryOffset;
  for (let index = 0; index < entries; index++) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) return null;
    const flags = buffer.readUInt16LE(offset + 8);
    let unpacked = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const nameStart = offset + 46;
    const extraStart = nameStart + nameLength;
    const next = extraStart + extraLength + commentLength;
    if (next > buffer.length) return null;

    if (unpacked === 0xffffffff) {
      const extended = zip64UnpackedSize(buffer, extraStart, extraLength);
      if (extended === null) return null;
      unpacked = extended;
    }
    if (flags & 0x0001) encrypted = true;
    names.push(buffer.toString('utf8', nameStart, extraStart));
    unpackedBytes += unpacked;
    offset = next;
  }
  return { names, unpackedBytes, encrypted };
}

function findEndOfCentralDirectory(buffer: Buffer): number {
  // 22 bytes of record and a comment of up to 65535 bytes, at the very end.
  const lowest = Math.max(0, buffer.length - 22 - 0xffff);
  for (let offset = buffer.length - 22; offset >= lowest; offset--) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) return offset;
  }
  return -1;
}

function readZip64End(buffer: Buffer, end: number): { entries: number; directorySize: number; directoryOffset: number } | null {
  const locator = end - 20;
  if (locator < 0 || buffer.readUInt32LE(locator) !== 0x07064b50) return null;
  const record = toSafeNumber(buffer.readBigUInt64LE(locator + 8));
  if (record === null || record + 56 > buffer.length || buffer.readUInt32LE(record) !== 0x06064b50) return null;
  const entries = toSafeNumber(buffer.readBigUInt64LE(record + 32));
  const directorySize = toSafeNumber(buffer.readBigUInt64LE(record + 40));
  const directoryOffset = toSafeNumber(buffer.readBigUInt64LE(record + 48));
  if (entries === null || directorySize === null || directoryOffset === null) return null;
  return { entries, directorySize, directoryOffset };
}

/** The uncompressed size from a ZIP64 extra field (header 0x0001), which comes first in it. */
function zip64UnpackedSize(buffer: Buffer, start: number, length: number): number | null {
  for (let offset = start; offset + 4 <= start + length; ) {
    const id = buffer.readUInt16LE(offset);
    const size = buffer.readUInt16LE(offset + 2);
    if (id === 0x0001) return size >= 8 && offset + 12 <= buffer.length ? toSafeNumber(buffer.readBigUInt64LE(offset + 4)) : null;
    offset += 4 + size;
  }
  return null;
}

function toSafeNumber(value: bigint): number | null {
  return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null;
}

// ── Compound documents: Office 97–2003 ──────────────────────────────────────────────────────────

const END_OF_CHAIN = 0xfffffffe;
const FREE_SECTOR = 0xffffffff;

interface CompoundEntry {
  name: string;
  type: number;
  start: number;
  size: number;
}

/**
 * A Word, Excel or PowerPoint file of the 97–2003 kind, from the names in its directory.
 *
 * VBA lives in a storage of its own (`Macros` in Word, `_VBA_PROJECT_CUR` in Excel, `VBA` inside
 * either), and a password-protected file of the 2007+ kind arrives wrapped in one of these with an
 * `EncryptedPackage` stream. Any other compound document — an Outlook message, an installer — is
 * not an office document.
 */
function compoundDocumentKind(buffer: Buffer): Detection {
  const layout = compoundLayout(buffer);
  const entries = layout && readCompoundDirectory(buffer, layout);
  if (!layout || !entries) return { refused: 'unknown' };
  const names = new Set(entries.map((entry) => entry.name));

  if (names.has('EncryptedPackage') || names.has('EncryptedSummary')) return { refused: 'encrypted' };
  if (['Macros', '_VBA_PROJECT_CUR', '_VBA_PROJECT', 'VBA'].some((name) => names.has(name))) return { refused: 'macros' };

  const root = entries.find((entry) => entry.type === 5) ?? null;
  const head = (entry: CompoundEntry, length: number) => streamHead(buffer, layout, root, entry, length);
  const word = entries.find((entry) => entry.name === 'WordDocument' && entry.type === 2);
  if (word) return wordIsEncrypted(head(word, 12)) ? { refused: 'encrypted' } : { kind: 'doc' };
  const workbook = entries.find((entry) => (entry.name === 'Workbook' || entry.name === 'Book') && entry.type === 2);
  if (workbook) return workbookIsEncrypted(head(workbook, 512)) ? { refused: 'encrypted' } : { kind: 'xls' };
  if (names.has('PowerPoint Document')) return { kind: 'ppt' };
  return { refused: 'unknown' };
}

interface CompoundLayout {
  sectorSize: number;
  miniCutoff: number;
  fat: number[];
}

function compoundLayout(buffer: Buffer): CompoundLayout | null {
  if (buffer.length < 512) return null;
  const sectorShift = buffer.readUInt16LE(0x1e);
  if (sectorShift !== 9 && sectorShift !== 12) return null;
  const sectorSize = 1 << sectorShift;
  const sectorCount = Math.floor(buffer.length / sectorSize);
  const fatSectorCount = buffer.readUInt32LE(0x2c);
  if (fatSectorCount > sectorCount) return null;

  // Where the FAT lives: 109 sector numbers in the header, the rest in a chain of DIFAT sectors.
  const fatSectors: number[] = [];
  for (let index = 0; index < 109 && fatSectors.length < fatSectorCount; index++) {
    fatSectors.push(buffer.readUInt32LE(0x4c + index * 4));
  }
  let difat = buffer.readUInt32LE(0x44);
  for (let hops = 0; fatSectors.length < fatSectorCount && difat < sectorCount && hops < sectorCount; hops++) {
    const base = (difat + 1) * sectorSize;
    const perSector = sectorSize / 4 - 1;
    for (let index = 0; index < perSector && fatSectors.length < fatSectorCount; index++) {
      fatSectors.push(buffer.readUInt32LE(base + index * 4));
    }
    difat = buffer.readUInt32LE(base + perSector * 4);
  }
  if (fatSectors.length < fatSectorCount || fatSectors.some((sector) => sector >= sectorCount)) return null;

  const fat: number[] = [];
  for (const sector of fatSectors) {
    const base = (sector + 1) * sectorSize;
    if (base + sectorSize > buffer.length) return null;
    for (let index = 0; index < sectorSize / 4; index++) fat.push(buffer.readUInt32LE(base + index * 4));
  }
  return { sectorSize, miniCutoff: buffer.readUInt32LE(0x38), fat };
}

/** The sectors of a chain, in order; null if it runs off the file, revisits a sector or never ends. */
function sectorChain(layout: CompoundLayout, buffer: Buffer, start: number): number[] | null {
  const sectorCount = Math.floor(buffer.length / layout.sectorSize);
  const chain: number[] = [];
  const seen = new Set<number>();
  for (let sector = start; sector !== END_OF_CHAIN; sector = layout.fat[sector]) {
    if (sector === FREE_SECTOR || sector >= sectorCount || sector >= layout.fat.length || seen.has(sector)) return null;
    seen.add(sector);
    chain.push(sector);
  }
  return chain;
}

function readCompoundDirectory(buffer: Buffer, layout: CompoundLayout): CompoundEntry[] | null {
  const chain = sectorChain(layout, buffer, buffer.readUInt32LE(0x30));
  if (!chain || chain.length === 0) return null;

  const entries: CompoundEntry[] = [];
  for (const sector of chain) {
    const base = (sector + 1) * layout.sectorSize;
    for (let offset = base; offset + 128 <= base + layout.sectorSize; offset += 128) {
      const type = buffer.readUInt8(offset + 0x42);
      if (type !== 1 && type !== 2 && type !== 5) continue;
      const nameBytes = Math.min(buffer.readUInt16LE(offset + 0x40), 64);
      const name = buffer.toString('utf16le', offset, offset + Math.max(0, nameBytes - 2));
      entries.push({ name, type, start: buffer.readUInt32LE(offset + 0x74), size: buffer.readUInt32LE(offset + 0x78) });
    }
  }
  return entries;
}

/** Streams shorter than the cutoff live in the mini stream, in sectors of this size. */
const MINI_SECTOR_SIZE = 64;

/**
 * The first bytes of a stream: from its first sector, or — for a stream shorter than the cutoff —
 * from its first mini sector, which lies inside the root entry's stream. Null if the file does not
 * hold them where it says.
 */
function streamHead(buffer: Buffer, layout: CompoundLayout, root: CompoundEntry | null, entry: CompoundEntry, length: number): Buffer | null {
  if (entry.size >= layout.miniCutoff) {
    const chain = sectorChain(layout, buffer, entry.start);
    if (!chain || chain.length === 0) return null;
    const base = (chain[0] + 1) * layout.sectorSize;
    return buffer.subarray(base, base + Math.min(length, layout.sectorSize, entry.size));
  }
  if (!root) return null;
  const container = sectorChain(layout, buffer, root.start);
  const offset = entry.start * MINI_SECTOR_SIZE;
  const sector = container?.[Math.floor(offset / layout.sectorSize)];
  if (sector === undefined || offset + MINI_SECTOR_SIZE > root.size) return null;
  const base = (sector + 1) * layout.sectorSize + (offset % layout.sectorSize);
  return buffer.subarray(base, base + Math.min(length, MINI_SECTOR_SIZE, entry.size));
}

/** Word's File Information Block: magic 0xA5EC, and `fEncrypted` (0x0100) in the flags at 0x0A. */
function wordIsEncrypted(head: Buffer | null): boolean {
  if (!head || head.length < 12 || head.readUInt16LE(0) !== 0xa5ec) return false;
  return (head.readUInt16LE(0x0a) & 0x0100) !== 0;
}

/** A protected workbook puts FILEPASS (0x002F) right after its BOF record. */
function workbookIsEncrypted(head: Buffer | null): boolean {
  if (!head || head.length < 8 || head.readUInt16LE(0) !== 0x0809) return false;
  const next = 4 + head.readUInt16LE(2);
  return next + 2 <= head.length && head.readUInt16LE(next) === 0x002f;
}

// ── Signing certificates ────────────────────────────────────────────────────────────────────────

/** A PKCS#12 file: a DER SEQUENCE whose first element is the version, INTEGER 3. */
function isPkcs12(buffer: Buffer): boolean {
  if (buffer.length < 8 || buffer[0] !== 0x30) return false;
  let offset = 2;
  const length = buffer[1];
  if (length & 0x80 && length !== 0x80) {
    const octets = length & 0x7f;
    if (octets < 1 || octets > 4) return false;
    offset += octets;
  }
  return buffer[offset] === 0x02 && buffer[offset + 1] === 0x01 && buffer[offset + 2] === 0x03;
}

// ── Markup ──────────────────────────────────────────────────────────────────────────────────────

/**
 * Vocabularies a browser acts on when it renders an XML document: XHTML and SVG run script, MathML
 * and XLink make links, XSLT and XML Events transform and handle events.
 */
const ACTIVE_NAMESPACES = [
  'http://www.w3.org/1999/xhtml',
  'http://www.w3.org/2000/svg',
  'http://www.w3.org/1998/Math/MathML',
  'http://www.w3.org/1999/xlink',
  'http://www.w3.org/1999/XSL/Transform',
  'http://www.w3.org/2001/xml-events',
];

/**
 * The first tags by which a browser takes a document it was given no type for as a web page
 * (WHATWG MIME Sniffing Standard, "rules for identifying an unknown MIME type"). The standard
 * names a space or `>` after each; any whitespace or `/` ends a tag name as well (`<script\tsrc=…>`,
 * `<br/>`), so those count too: refusing a little more is the safe side. A text that starts this
 * way is a page to any browser that sniffs, whatever it is called.
 */
const PAGE_SIGNATURE = /^<(!doctype html|html|head|script|iframe|h1|div|font|table|a|style|title|b|body|br|p|!--)[\s/>]/i;

/** The root of a web page, or of active content in one. Never the root of a data document. */
const PAGE_ROOT = /^(html|head|body|script|style|iframe|frame|frameset|object|embed|img|svg|math|template)$/i;

/**
 * XML, or refused as markup.
 *
 * Refused: a text a browser would take for a web page by its first tag (`PAGE_SIGNATURE`) — a
 * comment first included, as browsers sniff it; a root that is a page's (`PAGE_ROOT`), whatever
 * precedes it; any document that names a vocabulary a browser acts on (`ACTIVE_NAMESPACES`) —
 * content a browser runs; a DTD or an entity declaration — what XML parsers expand into
 * billion-laughs and external-entity reads; and an `xml-stylesheet` instruction — a transform a
 * browser applies, script included.
 *
 * Stored files are served with their type, `nosniff` and as downloads, so none of these could run
 * from this application; a file that is a page in all but name is still not kept as data, for
 * whatever opens it next.
 *
 * A namespace is an attribute value, and a parser expands character references in it before it
 * compares: `http&#x3a;//www.w3.org/1999/xhtml` IS the XHTML namespace. The text is read with its
 * references expanded, so writing a namespace that way does not hide it.
 */
function markupKind(text: string): Detection {
  if (PAGE_SIGNATURE.test(text.trimStart())) return { refused: 'markup' };
  if (/<!DOCTYPE/i.test(text) || /<!ENTITY/i.test(text) || /<\?xml-stylesheet/i.test(text)) return { refused: 'markup' };
  const expanded = expandReferences(text).toLowerCase();
  if (ACTIVE_NAMESPACES.some((namespace) => expanded.includes(namespace.toLowerCase()))) return { refused: 'markup' };
  const root = rootElement(text);
  if (!root) return { refused: 'unknown' };
  const local = root.includes(':') ? root.slice(root.indexOf(':') + 1) : root;
  if (PAGE_ROOT.test(local)) return { refused: 'markup' };
  if (/<\?OFX\s/.test(text) || local === 'OFX') return { kind: 'ofx' };
  return { kind: 'xml' };
}

/** XML's character references and its five predefined entities, expanded as a parser expands them. */
function expandReferences(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|amp|lt|gt|quot|apos);/gi, (whole, reference: string) => {
    const lower = reference.toLowerCase();
    if (lower.startsWith('#')) {
      const code = lower.startsWith('#x') ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return PREDEFINED_ENTITIES[lower] ?? whole;
  });
}

const PREDEFINED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** The first element's name, past the declaration, comments and processing instructions. */
function rootElement(text: string): string | null {
  let rest = text.trimStart();
  for (let guard = 0; guard < 1000; guard++) {
    if (rest.startsWith('<?')) {
      const end = rest.indexOf('?>');
      if (end < 0) return null;
      rest = rest.slice(end + 2).trimStart();
    } else if (rest.startsWith('<!--')) {
      const end = rest.indexOf('-->');
      if (end < 0) return null;
      rest = rest.slice(end + 3).trimStart();
    } else {
      const match = /^<([A-Za-z_][\w.:-]*)[\s/>]/.exec(rest);
      return match ? match[1] : null;
    }
  }
  return null;
}

// ── Text ────────────────────────────────────────────────────────────────────────────────────────

/** Control characters text may carry: tab, line feed, vertical tab, form feed, carriage return, DOS end-of-file. */
const TEXT_CONTROLS = new Set([0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x1a]);

/**
 * Text, in UTF-8 or a single-byte encoding: no NUL, and at most one control character in a hundred
 * besides the ones text carries. A binary file fails within its first bytes.
 */
function isText(buffer: Buffer): boolean {
  let controls = 0;
  for (let index = 0; index < buffer.length; index++) {
    const byte = buffer[index];
    if (byte === 0) return false;
    if ((byte < 0x20 && !TEXT_CONTROLS.has(byte)) || byte === 0x7f) controls++;
  }
  return controls * 100 <= buffer.length;
}

function startsWith(buffer: Buffer, ascii: string): boolean {
  return buffer.length >= ascii.length && buffer.toString('latin1', 0, ascii.length) === ascii;
}

function startsWithBytes(buffer: Buffer, bytes: number[]): boolean {
  return buffer.length >= bytes.length && bytes.every((byte, index) => buffer[index] === byte);
}
