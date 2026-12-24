import * as ExcelJS from 'exceljs';
import { Readable } from 'node:stream';
import { listZipEntries } from '../../common/archives/zip-archive';

export type SheetCell = string | number | boolean | null;

/** What a statistics workbook unpacks to at most: the ones read here are under 15 MB. */
const MAX_UNPACKED_BYTES = 120_000_000;

/** The workbook is not one, unpacks to more than any of these does, or has no such sheet. */
export class WorkbookError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'WorkbookError';
  }
}

/**
 * One sheet of a workbook an authority publishes, as rows of plain cells: a formula by its result, a
 * date as its day, rich text as its words. Read as a stream, and only that sheet kept.
 */
export async function sheetRows(bytes: Buffer, sheet: string): Promise<SheetCell[][]> {
  let unpacked: number;
  try {
    unpacked = listZipEntries(bytes).reduce((total, entry) => total + entry.unpackedBytes, 0);
  } catch {
    throw new WorkbookError('the document is not a workbook');
  }
  if (unpacked > MAX_UNPACKED_BYTES) throw new WorkbookError('the workbook unpacks to more than it should');

  const reader = new ExcelJS.stream.xlsx.WorkbookReader(Readable.from([bytes]), { worksheets: 'emit', sharedStrings: 'cache', hyperlinks: 'ignore', styles: 'cache', entries: 'ignore' });
  let found: SheetCell[][] | null = null;
  for await (const worksheet of reader) {
    // A sheet left unread stops the ones after it: the others are drained, not kept.
    const wanted = (worksheet as unknown as { name: string }).name === sheet;
    const rows: SheetCell[][] = [];
    for await (const row of worksheet) {
      if (!wanted) continue;
      const values = (row.values as ExcelJS.CellValue[]).slice(1);
      rows.push(Array.from(values, plain));
    }
    if (wanted) found = rows;
  }
  if (!found) throw new WorkbookError(`the workbook has no sheet «${sheet}»`);
  return found;
}

function plain(value: ExcelJS.CellValue | undefined): SheetCell {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value !== 'object') return value;
  if ('result' in value) return plain(value.result as ExcelJS.CellValue);
  if ('richText' in value) return value.richText.map(({ text }) => text).join('');
  if ('text' in value) return value.text;
  return null;
}
