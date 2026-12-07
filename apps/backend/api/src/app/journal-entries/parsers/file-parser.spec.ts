import * as ExcelJS from 'exceljs';
import { FileParserService } from './file-parser.service';
import { inspectedFile } from '../../common/uploads/testing/inspected-file';
import { sampleXlsx, zipFile } from '../../common/uploads/testing/sample-files';

/**
 * Reading an uploaded spreadsheet or CSV into rows.
 *
 * ## Why the library changed
 *
 * `xlsx@0.18.5` — the version the npm registry serves — carries two HIGH advisories that
 * `npm audit` reports by name: prototype pollution (GHSA-4r6h-8v6p-xvw6, fixed in 0.19.3) and a
 * regular-expression denial of service (GHSA-5pgg-2g8v-p4x9, fixed in 0.20.2). Both are in the
 * parsing path, and the parsing path is an authenticated file upload. The registry copy is frozen
 * at 0.18.5, so there was no version to move to.
 *
 * ## And the defect that came with it
 *
 * `XLSX.utils.sheet_to_json` omits empty cells, and the headers were taken from
 * `Object.keys(data[0])` — so a column whose *first* data row happened to be blank vanished from
 * the header list. A mapping screen then offered the wrong columns, and a mapping that points at
 * the wrong column posts real money to the wrong account.
 */
describe('FileParserService', () => {
  const parser = new FileParserService();

  /** The file as the import routes hand it over: inspected as a `journalImport`, typed by its bytes. */
  const asFile = (buffer: Buffer, name: string) => inspectedFile('journalImport', name, buffer);

  const CSV = 'diario.csv';
  const XLSX = 'diario.xlsx';

  /** A workbook built in memory, so the test states exactly what the file contains. */
  async function workbook(
    rows: (string | number | Date | null)[][],
  ): Promise<Buffer> {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Diario');
    for (const row of rows) sheet.addRow(row);
    return Buffer.from(await book.xlsx.writeBuffer());
  }

  describe('CSV', () => {
    it('reads the header and the rows', async () => {
      const result = await parser.parse(
        await asFile(Buffer.from('Fecha,Concepto,Debe\n10/03/2026,Venta,"58.750,00"\n'), CSV),
        undefined,
      );

      expect(result.headers).toEqual(['Fecha', 'Concepto', 'Debe']);
      expect(result.data).toEqual([
        { Fecha: '10/03/2026', Concepto: 'Venta', Debe: '58.750,00' },
      ]);
    });

    /**
     * Excel writes a byte-order mark ahead of a UTF-8 CSV. Without stripping it the first column
     * is named `<BOM>Fecha`, which no mapping can ever match — and the failure looks like a typo
     * in the user's own file.
     */
    it('strips the byte-order mark Excel writes', async () => {
      const result = await parser.parse(
        await asFile(Buffer.from('﻿Fecha,Concepto\n10/03/2026,Venta\n'), CSV),
        undefined,
      );
      expect(result.headers[0]).toBe('Fecha');
    });

    it('leaves the amounts as text for the caller to read in its declared convention', async () => {
      const result = await parser.parse(
        await asFile(Buffer.from('Concepto,Debe\nVenta,"58.750,00"\n'), CSV),
        undefined,
      );
      // Not 58.75, and not 58750: the parser does not decide, `parseDecimal` does.
      expect(result.data[0]['Debe']).toBe('58.750,00');
    });

    /**
     * A comma-decimal file written with comma delimiters and no quoting.
     *
     * `58.750,00` is cut into `58.750` and a stray `00`, and papaparse reports it as a field
     * mismatch. Tolerating that — as every `FieldMismatch` used to be — imported an amount a
     * thousand times too small, silently.
     */
    it('refuses a row whose delimiter cut through a value', async () => {
      await expect(
        parser.parse(await asFile(Buffer.from('Concepto,Debe\nVenta,58.750,00\n'), CSV), undefined),
      ).rejects.toMatchObject({ messageKey: 'journal_entries.csv_file_cannot_read_detail' });
    });

    it('tolerates a short trailing row, whose missing columns simply read as empty', async () => {
      const result = await parser.parse(
        await asFile(Buffer.from('Concepto,Debe,Haber\nVenta,100\n'), CSV),
        undefined,
      );
      expect(result.data[0]['Concepto']).toBe('Venta');
      expect(result.data[0]['Debe']).toBe('100');
    });

    it('refuses a file it cannot read rather than returning half of it', async () => {
      await expect(
        parser.parse(await asFile(Buffer.from('Fecha,Concepto\n"sin cerrar,Venta\n'), CSV), undefined),
      ).rejects.toMatchObject({ messageKey: 'journal_entries.csv_file_cannot_read_detail' });
    });
  });

  describe('Excel', () => {
    it('reads the header row and every row under it', async () => {
      const file = await workbook([
        ['Asiento', 'Fecha', 'Cuenta', 'Debe'],
        ['A1', '10/03/2026', '1102', '58.750,00'],
        ['A1', '10/03/2026', '4100', ''],
      ]);

      const result = await parser.parse(await asFile(file, XLSX), undefined);
      expect(result.headers).toEqual(['Asiento', 'Fecha', 'Cuenta', 'Debe']);
      expect(result.data).toHaveLength(2);
      expect(result.data[0]).toEqual({
        Asiento: 'A1',
        Fecha: '10/03/2026',
        Cuenta: '1102',
        Debe: '58.750,00',
      });
    });

    /**
     * The defect `sheet_to_json` came with: it omits empty cells, so a column whose first data row
     * is blank disappeared from `Object.keys(data[0])` entirely.
     */
    it('keeps a column whose first data row is blank', async () => {
      const file = await workbook([
        ['Asiento', 'Debe', 'Haber'],
        ['A1', '100', null],
        ['A1', null, '100'],
      ]);

      const result = await parser.parse(await asFile(file, XLSX), undefined);
      expect(result.headers).toEqual(['Asiento', 'Debe', 'Haber']);
      expect(result.data[0]['Haber']).toBe('');
      expect(result.data[1]['Haber']).toBe('100');
    });

    it('reads a numeric cell as the text it shows, without deciding what it means', async () => {
      const file = await workbook([
        ['Asiento', 'Debe'],
        ['A1', 58750.5],
      ]);

      const result = await parser.parse(await asFile(file, XLSX), undefined);
      expect(result.data[0]['Debe']).toBe('58750.5');
    });

    /**
     * A date cell has no zone. Reading it in the server's — which is UTC in every deployment —
     * would move it by a day for a workbook written anywhere east or west of Greenwich.
     */
    it('reads a date cell as its calendar day', async () => {
      const file = await workbook([
        ['Asiento', 'Fecha'],
        ['A1', new Date(Date.UTC(2026, 2, 10))],
      ]);

      const result = await parser.parse(await asFile(file, XLSX), undefined);
      expect(result.data[0]['Fecha']).toBe('2026-03-10');
    });

    it('skips a wholly empty row rather than importing it as an entry', async () => {
      const file = await workbook([
        ['Asiento', 'Debe'],
        ['A1', '100'],
        [null, null],
        ['A2', '200'],
      ]);

      const result = await parser.parse(await asFile(file, XLSX), undefined);
      expect(result.data.map((row) => row['Asiento'])).toEqual(['A1', 'A2']);
    });

    it('refuses a workbook it cannot read', async () => {
      // Laid out as a workbook — so inspection takes it for one — with its workbook part cut off mid-element.
      const truncated = zipFile([
        { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>' },
        { name: 'xl/workbook.xml', data: '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheets><sheet name="Diario" sheetId="1"' },
      ]);
      await expect(parser.parse(await asFile(truncated, XLSX), undefined)).rejects.toMatchObject({
        messageKey: 'journal_entries.excel_file_cannot_read_detail',
      });
    });

    it('says a workbook without a single sheet has no data', async () => {
      await expect(parser.parse(await asFile(sampleXlsx(), XLSX), undefined)).rejects.toMatchObject({
        messageKey: 'journal_entries.file_contains_no_data',
      });
    });

    /**
     * Which reader ran used to follow the type the browser declared, so text sent as a workbook
     * reached the workbook reader and failed as a corrupt one. It is now judged by its bytes: text
     * named `.xlsx` is not a workbook, and never reaches a reader.
     */
    it('never receives text that only claims to be a workbook', async () => {
      await expect(asFile(Buffer.from('no soy un libro de Excel'), XLSX)).rejects.toMatchObject({
        messageKey: 'storage.content_not_allowed',
      });
    });
  });

  /** A file of a kind no journal import reads is refused before any reader, by the import's policy. */
  it('refuses a type it does not read', async () => {
    await expect(asFile(Buffer.from('%PDF-1.7\n%%EOF\n'), 'diario.csv')).rejects.toMatchObject({
      messageKey: 'storage.content_not_allowed',
      status: 415,
    });
  });

  it('says so when the upload carried no bytes, naming the file', async () => {
    await expect(asFile(Buffer.alloc(0), CSV)).rejects.toMatchObject({
      messageKey: 'storage.upload_empty_file',
      status: 400,
    });
  });

  it('reads a CSV as a CSV whatever the browser declared it as', async () => {
    // Excel-equipped browsers declare a CSV as `application/vnd.ms-excel`; the declared type is not
    // even part of what reaches the reader.
    const file = await asFile(Buffer.from('Fecha,Concepto\n10/03/2026,Venta\n'), CSV);
    expect(file.kind).toBe('csv');
    const result = await parser.parse(file, undefined);
    expect(result.data).toEqual([{ Fecha: '10/03/2026', Concepto: 'Venta' }]);
  });
});
