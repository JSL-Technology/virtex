import { MAX_FILE_NAME_LENGTH, fileNameOf } from './file-name';

describe('the name of a file', () => {
  it('is left as it is when it is already one', () => {
    expect(fileNameOf('Factura B0100000123.pdf')).toBe('Factura B0100000123.pdf');
    expect(fileNameOf('Recibo año 2026 (copia).PDF')).toBe('Recibo año 2026 (copia).PDF');
    expect(fileNameOf('Año «2026».csv')).toBe('Año «2026».csv');
  });

  it('that the product composed is kept whole, its separators made plain', () => {
    expect(fileNameOf('2026/0001.pdf')).toBe('2026_0001.pdf');
    expect(fileNameOf('A\\B/C.xml')).toBe('A_B_C.xml');
    expect(fileNameOf('../../etc/passwd')).toBe('.._.._etc_passwd');
  });

  it('that a sender gives is only its last part, whichever way their system separates folders', () => {
    expect(fileNameOf('C:\\fakepath\\factura.pdf', 'last')).toBe('factura.pdf');
    expect(fileNameOf('../../etc/passwd', 'last')).toBe('passwd');
    expect(fileNameOf('carpeta/sub\\factura.pdf', 'last')).toBe('factura.pdf');
  });

  it.each(['\u0000', '\r\n', '\u007f', '\u0085', '\u202a', '\u202e', '\u2066', '\u2069', '\u200e', '\u200f', '\u061c'])(
    'does not carry a character that is not seen (%j): a name reads as what it is',
    (hidden) => {
      expect(fileNameOf(`factura${hidden}fdp.exe`)).toBe('facturafdp.exe');
      expect(fileNameOf(`factura${hidden}fdp.exe`, 'last')).toBe('facturafdp.exe');
    },
  );

  it('writes an accent one way: `o` and its mark are `ó`', () => {
    expect(fileNameOf('cotizacio\u0301n.pdf')).toBe('cotización.pdf');
  });

  it('is cut at what a column holds, and never through the middle of a character', () => {
    expect(fileNameOf('a'.repeat(400) + '.pdf')).toBe('a'.repeat(MAX_FILE_NAME_LENGTH));
    expect(fileNameOf('📄'.repeat(300))).toBe('📄'.repeat(MAX_FILE_NAME_LENGTH));
  });

  it.each([undefined, null, '', '   ', '.', '..', '\u0000\u202e'])('is given one when it has none (%j)', (nothing) => {
    expect(fileNameOf(nothing)).toBe('file');
    expect(fileNameOf(nothing, 'last')).toBe('file');
    expect(fileNameOf(nothing, 'whole', 'documento')).toBe('documento');
  });

  it('of a folder is none', () => expect(fileNameOf('carpeta/', 'last')).toBe('file'));
});
