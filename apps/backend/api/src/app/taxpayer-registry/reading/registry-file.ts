import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import { ZipArchiveError, ZipEntry, ZipFault, listZipEntries, openZipEntry } from '../../common/archives/zip-archive';
import {
  type MarketTaxpayerRegistry,
  type PublishedTaxpayer,
  type RegistryEncoding,
  type RegistryRefusal,
  TaxpayerRegistryFormatError,
} from '../../markets';

/**
 * A registry file, read strictly and without ever holding it unpacked (ADR-0034).
 *
 * The file is a ZIP with one text of quoted fields. Everything that decides how it is read is
 * settled before a row is: it is one file, its header is the published one, letter by letter, and
 * the encoding is the one in which that header is written. Then every row is read or the file is
 * refused, naming the line and the column.
 *
 * Unquoted fields are refused on purpose. The authority quotes them all; the file that has none is
 * one a spreadsheet saved, and a spreadsheet takes `00112345673` for a number and drops its zeros,
 * which turns a person's cédula into some company's RNC without a word.
 */

/** Past this the archive is not the registry of any market: the largest today unpacks to 117 MB. */
export const MAX_UNPACKED_BYTES = 512 * 1024 * 1024;
/** Longer than any line the format allows: what has no line break by then is not this file. */
const MAX_LINE = 4096;

export interface RegistryFileDescription {
  readonly entryName: string;
  readonly encoding: RegistryEncoding;
  /** The day the authority wrote the file, as the archive records it. */
  readonly writtenOn: string | null;
}

export interface RegistryBatch {
  /** Line of the file the first row is on; the header is line 1. */
  readonly firstLine: number;
  readonly rows: readonly PublishedTaxpayer[];
}

export interface RegistryReading {
  readonly rowCount: number;
  /** Fingerprint of the text inside, which two archives of the same registry share. */
  readonly contentSha256: string;
}

/** What the file is, from its first bytes: refused here, it is refused before being kept. */
export async function describeRegistryFile(archive: Buffer, registry: MarketTaxpayerRegistry): Promise<RegistryFileDescription> {
  const entry = onlyEntry(archive);
  const head = await firstLine(open(archive, entry));
  return { entryName: entry.name, encoding: encodingOf(head, registry), writtenOn: entry.modifiedOn };
}

/**
 * Every row of the file, handed over in batches as it is unpacked. `take` is awaited, so a slow
 * database slows the reading instead of filling the memory.
 */
export async function readRegistryFile(
  archive: Buffer,
  registry: MarketTaxpayerRegistry,
  batchSize: number,
  take: (batch: RegistryBatch) => Promise<void>,
): Promise<RegistryReading> {
  const { encoding } = await describeRegistryFile(archive, registry);
  const fingerprint = createHash('sha256');
  // Node's own latin1 maps every byte to itself. `TextDecoder('latin1')` is windows-1252, where byte
  // 0x90 would become another character. A byte that is not UTF-8 becomes U+FFFD, refused with its line.
  const utf8 = encoding === 'utf-8' ? new TextDecoder('utf-8') : null;

  let line = 0;
  let rowCount = 0;
  let pending = '';
  let batch: PublishedTaxpayer[] = [];
  let firstLineOfBatch = 2;

  const readLines = async (text: string): Promise<void> => {
    const lines = (pending + text).split('\n');
    pending = lines.pop() ?? '';
    if (pending.length > MAX_LINE) throw new TaxpayerRegistryFormatError('unclosed_quote', { line: line + 1 });
    for (const raw of lines) {
      line++;
      if (line === 1) continue; // the header, already checked
      batch.push(readRow(raw, line, registry));
      if (batch.length === batchSize) await flush();
    }
  };
  const flush = async (): Promise<void> => {
    if (batch.length === 0) return;
    const rows = batch;
    const firstOfThese = firstLineOfBatch;
    batch = [];
    firstLineOfBatch += rows.length;
    rowCount += rows.length;
    await take({ firstLine: firstOfThese, rows });
  };

  await failingAsRegistry(async () => {
    for await (const chunk of open(archive, onlyEntry(archive)) as AsyncIterable<Buffer>) {
      fingerprint.update(chunk);
      await readLines(utf8 ? utf8.decode(chunk, { stream: true }) : chunk.toString('latin1'));
    }
  });
  if (utf8) await readLines(utf8.decode());
  // Every published line ends in a line break: a last one without it was cut on the way.
  if (pending !== '') throw new TaxpayerRegistryFormatError('cut_off', { line: line + 1 });
  await flush();
  if (rowCount === 0) throw new TaxpayerRegistryFormatError('empty_file');
  return { rowCount, contentSha256: fingerprint.digest('hex') };
}

function readRow(raw: string, line: number, registry: MarketTaxpayerRegistry): PublishedTaxpayer {
  if (raw.includes('\uFFFD')) throw new TaxpayerRegistryFormatError('invalid_encoding', { line });
  const fields = splitQuoted(raw.endsWith('\r') ? raw.slice(0, -1) : raw, line);
  if (fields.length !== registry.columns.length) throw new TaxpayerRegistryFormatError('wrong_column_count', { line, column: fields.length });
  try {
    return registry.read(fields);
  } catch (error) {
    if (error instanceof TaxpayerRegistryFormatError) throw new TaxpayerRegistryFormatError(error.reason, { ...error.at, line });
    throw error;
  }
}

/** The fields of a line, every one between quotes; a quote inside a field is written twice. */
export function splitQuoted(text: string, line: number): string[] {
  const fields: string[] = [];
  let at = 0;
  for (;;) {
    const column = fields.length + 1;
    if (text[at] !== '"') throw new TaxpayerRegistryFormatError('unquoted_field', { line, column });
    let field = '';
    let from = at + 1;
    for (;;) {
      const quote = text.indexOf('"', from);
      if (quote < 0) throw new TaxpayerRegistryFormatError('unclosed_quote', { line, column });
      field += text.slice(from, quote);
      if (text[quote + 1] !== '"') {
        at = quote + 1;
        break;
      }
      field += '"';
      from = quote + 2;
    }
    fields.push(field);
    if (at === text.length) return fields;
    if (text[at] !== ',') throw new TaxpayerRegistryFormatError('wrong_separator', { line, column });
    at++;
  }
}

function onlyEntry(archive: Buffer): ZipEntry {
  try {
    const entries = listZipEntries(archive);
    if (entries.length === 0) throw new TaxpayerRegistryFormatError('empty_file');
    if (entries.length > 1) throw new TaxpayerRegistryFormatError('several_files');
    return entries[0];
  } catch (error) {
    throw asRegistryError(error);
  }
}

function open(archive: Buffer, entry: ZipEntry): Readable {
  try {
    return openZipEntry(archive, entry, MAX_UNPACKED_BYTES);
  } catch (error) {
    throw asRegistryError(error);
  }
}

/** The bytes of the first line, and nothing else unpacked. */
async function firstLine(stream: Readable): Promise<Buffer> {
  return failingAsRegistry(async () => {
    let head = Buffer.alloc(0);
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf(0x0a);
      if (end >= 0) return head.subarray(0, head[end - 1] === 0x0d ? end - 1 : end); // leaving the loop closes the stream
      if (head.length > MAX_LINE) break;
    }
    throw new TaxpayerRegistryFormatError('unknown_header', { line: 1 });
  });
}

/** The encoding in which the published header gives exactly these bytes. */
function encodingOf(header: Buffer, registry: MarketTaxpayerRegistry): RegistryEncoding {
  const published = registry.columns.join(',');
  const encoding = registry.encodings.find((candidate) => header.equals(Buffer.from(published, candidate === 'utf-8' ? 'utf8' : 'latin1')));
  if (!encoding) throw new TaxpayerRegistryFormatError('unknown_header', { line: 1 });
  return encoding;
}

async function failingAsRegistry<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw asRegistryError(error);
  }
}

const REFUSAL_OF: Readonly<Record<ZipFault, RegistryRefusal>> = {
  not_an_archive: 'not_an_archive',
  encrypted: 'not_an_archive',
  too_many_entries: 'several_files',
  unpacks_too_large: 'unpacks_too_large',
  corrupt: 'corrupt_archive',
};

function asRegistryError(error: unknown): unknown {
  return error instanceof ZipArchiveError ? new TaxpayerRegistryFormatError(REFUSAL_OF[error.fault]) : error;
}
