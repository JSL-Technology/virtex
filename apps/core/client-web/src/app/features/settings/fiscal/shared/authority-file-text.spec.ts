import {
  AuthorityFileEncodingError,
  authorityFileText,
} from './authority-file-text';

/**
 * An authority's XML file, read in the encoding it is in (F-47): the SII's authorisation of folios
 * travels inside every timbre byte for byte, so a CAF read with the wrong encoding is a CAF whose
 * digest is not the SII's.
 */
describe('authorityFileText', () => {
  const bytesOf = (...parts: (string | number[])[]) =>
    Uint8Array.from(
      parts.flatMap((part) =>
        typeof part === 'string' ? [...new TextEncoder().encode(part)] : part,
      ),
    );

  it('reads a file that declares no encoding and is not UTF-8 as ISO-8859-1, as the SII delivers it', () => {
    expect(
      authorityFileText(
        bytesOf('<?xml version="1.0"?><RS>PE', [0xd1], 'A</RS>'),
      ),
    ).toBe('<?xml version="1.0"?><RS>PEÑA</RS>');
  });

  it('reads a file that declares no encoding and is UTF-8 as UTF-8, as XML prescribes', () => {
    expect(
      authorityFileText(bytesOf('<?xml version="1.0"?><RS>PEÑA</RS>')),
    ).toBe('<?xml version="1.0"?><RS>PEÑA</RS>');
  });

  it('reads the encoding the file declares, ISO-8859-1 exactly rather than windows-1252', () => {
    // 0x80 is a control character in ISO-8859-1 and «€» in windows-1252, which is what the browser's
    // «iso-8859-1» decoder means: the server refuses the control character instead of signing a euro.
    const text = authorityFileText(
      bytesOf(
        '<?xml version="1.0" encoding="ISO-8859-1"?><RS>',
        [0xd1, 0x80],
        '</RS>',
      ),
    );
    expect(text).toBe(
      '<?xml version="1.0" encoding="ISO-8859-1"?><RS>Ñ\u0080</RS>',
    );
  });

  it('refuses a file that declares UTF-8 and is not', () => {
    expect(() =>
      authorityFileText(
        bytesOf('<?xml version="1.0" encoding="UTF-8"?><RS>', [0xd1], '</RS>'),
      ),
    ).toThrow(AuthorityFileEncodingError);
  });

  it('refuses an encoding it does not decode, by name, rather than guessing', () => {
    expect(() =>
      authorityFileText(bytesOf('<?xml version="1.0" encoding="UTF-16"?>')),
    ).toThrow(expect.objectContaining({ encoding: 'UTF-16' }));
  });
});
