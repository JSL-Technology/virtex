import { MAX_FILE_NAME_LENGTH, safeFileName, withExtension } from './file-names';

describe('safeFileName', () => {
  it('keeps an ordinary name as it was', () => {
    expect(safeFileName('Factura B0100000123.pdf')).toBe('Factura B0100000123.pdf');
    expect(safeFileName('Recibo año 2026 (copia).PDF')).toBe('Recibo año 2026 (copia).PDF');
  });

  it('keeps only the last path segment, whichever separator the sender used', () => {
    expect(safeFileName('C:\\fakepath\\factura.pdf')).toBe('factura.pdf');
    expect(safeFileName('../../etc/passwd')).toBe('passwd');
    expect(safeFileName('carpeta/sub\\factura.pdf')).toBe('factura.pdf');
  });

  it('drops control characters', () => {
    expect(safeFileName('fac\u0000tura\r\n.pdf')).toBe('factura.pdf');
    expect(safeFileName('fac\u007ftu\u0085ra.pdf')).toBe('factura.pdf');
  });

  it('drops the bidirectional controls that make a name read in another order', () => {
    // Shown as written, U+202E turns this into what looks like `facturaexe.pdf`.
    expect(safeFileName('factura\u202efdp.exe')).toBe('facturafdp.exe');
    for (const control of ['\u061c', '\u200e', '\u200f', '\u202a', '\u202b', '\u202c', '\u202d', '\u2066', '\u2067', '\u2068', '\u2069']) {
      expect(safeFileName(`a${control}b.pdf`)).toBe('ab.pdf');
    }
  });

  it('writes accents one way, whichever the sender’s system used', () => {
    expect(safeFileName('cotizacio\u0301n.pdf')).toBe('cotización.pdf');
  });

  it('cuts a long name to what a column holds, counting characters, not code units', () => {
    expect(safeFileName('a'.repeat(400) + '.pdf')).toBe('a'.repeat(MAX_FILE_NAME_LENGTH));
    const emoji = safeFileName('📄'.repeat(300));
    expect(Array.from(emoji)).toHaveLength(MAX_FILE_NAME_LENGTH);
    expect(emoji).toBe('📄'.repeat(MAX_FILE_NAME_LENGTH));
  });

  it('names a file that has no usable name `file`', () => {
    for (const raw of [undefined, '', '   ', '.', '..', 'carpeta/', 'C:\\', '\u0000\u202e', 'a/..']) {
      expect(safeFileName(raw)).toBe('file');
    }
  });
});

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
