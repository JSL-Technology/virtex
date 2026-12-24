import * as ExcelJS from 'exceljs';
import { sheetRows, WorkbookError } from './workbook';

const workbookWith = async (sheets: Record<string, unknown[][]>): Promise<Buffer> => {
  const workbook = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) workbook.addWorksheet(name).addRows(rows);
  return Buffer.from(await workbook.xlsx.writeBuffer());
};

describe('the sheet of an authority’s workbook', () => {
  it('is its rows, each cell as a plain value, whatever sheets come before or after it', async () => {
    const bytes = await workbookWith({
      Promedio: [['otra']],
      Diario: [
        ['Año', 'Mes', 'Día', 'EURO'],
        [2026, 'Dic', 22, 64.7678],
        [2026, 'Dic', 23, null, 'nota'],
        [{ formula: 'A2+1', result: 2027 }, { richText: [{ text: 'En' }, { text: 'e' }] }, new Date('2027-01-04T00:00:00Z'), { text: 'bcrd', hyperlink: 'https://bcrd.test' }],
      ],
      Anual: [['otra más']],
    });
    expect(await sheetRows(bytes, 'Diario')).toEqual([
      ['Año', 'Mes', 'Día', 'EURO'],
      [2026, 'Dic', 22, 64.7678],
      [2026, 'Dic', 23, null, 'nota'],
      [2027, 'Ene', '2027-01-04', 'bcrd'],
    ]);
    expect(await sheetRows(bytes, 'Anual')).toEqual([['otra más']]);
  });

  it('refuses what is not a workbook and a workbook without the sheet', async () => {
    await expect(sheetRows(Buffer.from('<html>Mantenimiento</html>'), 'Diario')).rejects.toThrow(WorkbookError);
    await expect(sheetRows(await workbookWith({ Otra: [['x']] }), 'Diario')).rejects.toThrow('no sheet «Diario»');
  });
});
