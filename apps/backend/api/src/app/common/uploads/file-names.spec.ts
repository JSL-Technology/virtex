import { MAX_FILE_NAME_LENGTH } from '@virtex/shared/formats';
import { withExtension } from './file-names';

describe('withExtension', () => {
  it('gives the name the extension of what the file is', () => {
    expect(withExtension('factura.PDF', 'pdf')).toBe('factura.pdf');
    expect(withExtension('foto.png', 'jpg')).toBe('foto.jpg');
    expect(withExtension('informe', 'xlsx')).toBe('informe.xlsx');
  });

  it('replaces only the last extension', () => {
    expect(withExtension('factura.pdf.exe', 'pdf')).toBe('factura.pdf.pdf');
    expect(withExtension('copia.2026.10.csv', 'csv')).toBe('copia.2026.10.csv');
  });

  it('names a file with nothing before its extension `file`', () => {
    expect(withExtension('.pdf', 'pdf')).toBe('file.pdf');
  });

  it('keeps the result within the column, extension included', () => {
    const name = withExtension(`${'a'.repeat(MAX_FILE_NAME_LENGTH)}.png`, 'jpeg');
    expect(Array.from(name)).toHaveLength(MAX_FILE_NAME_LENGTH);
    expect(name.endsWith('.jpeg')).toBe(true);
  });
});
