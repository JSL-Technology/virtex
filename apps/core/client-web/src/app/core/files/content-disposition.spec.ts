import { fileNameFromContentDisposition } from './content-disposition';

/**
 * Cases from RFC 6266 (appendix D) and from the browsers' common test suite (tc2231), plus the
 * headers the API itself writes (`common/http/file-response.ts`).
 */
describe('fileNameFromContentDisposition', () => {
  it.each([
    ['attachment; filename="foo.html"', 'foo.html'],
    ['inline; filename="foo.pdf"', 'foo.pdf'],
    ['attachment; filename=foo.html', 'foo.html'],
    ['attachment; FILENAME="foo.html"', 'foo.html'],
    ['attachment;filename="foo.html"', 'foo.html'],
    ['attachment; filename = "foo.html"', 'foo.html'],
    ['attachment; filename="\\"quoting\\" tested.html"', '"quoting" tested.html'],
    ['attachment; filename="Here\'s a semicolon;.html"', "Here's a semicolon;.html"],
    ['attachment; foo="\\"\\\\";filename="foo.html"', 'foo.html'],
    ['attachment; foo="bar"; filename="foo.html"', 'foo.html'],
    ['attachment; filename="foo.html"; filename="bar.html"', 'foo.html'],
    ['filename="foo.html"', 'foo.html'],
  ])('reads `filename` from %s', (header, name) => {
    expect(fileNameFromContentDisposition(header)).toBe(name);
  });

  it.each([
    ["attachment; filename*=UTF-8''foo-%c3%a4-%e2%82%ac.html", 'foo-ä-€.html'],
    ["attachment; filename*=utf-8'en'%e2%82%ac%20rates", '€ rates'],
    ["attachment; filename*=iso-8859-1''foo-%E4.html", 'foo-ä.html'],
    ["attachment; filename*=UTF-8''A-%2541.html", 'A-%41.html'],
    ["attachment; filename*= UTF-8''foo-%c3%a4.html", 'foo-ä.html'],
  ])('decodes `filename*` from %s', (header, name) => {
    expect(fileNameFromContentDisposition(header)).toBe(name);
  });

  it('prefers `filename*` to `filename`, wherever each stands', () => {
    expect(fileNameFromContentDisposition("attachment; filename=\"foo-ae.html\"; filename*=UTF-8''foo-%c3%a4.html")).toBe('foo-ä.html');
    expect(fileNameFromContentDisposition("attachment; filename*=UTF-8''foo-%c3%a4.html; filename=\"foo-ae.html\"")).toBe('foo-ä.html');
  });

  it('falls back to `filename` when `filename*` cannot be read', () => {
    // A charset a reader is not required to know, a broken escape, a value without its two quotes.
    expect(fileNameFromContentDisposition("attachment; filename*=x-klingon''foo; filename=\"bar.html\"")).toBe('bar.html');
    expect(fileNameFromContentDisposition("attachment; filename*=UTF-8''foo-%c3%a4%.html; filename=\"foo.html\"")).toBe('foo.html');
    expect(fileNameFromContentDisposition("attachment; filename*=iso-8859-1''foo-%E.html; filename=\"foo.html\"")).toBe('foo.html');
    expect(fileNameFromContentDisposition('attachment; filename*=foo-%c3%a4.html; filename="foo.html"')).toBe('foo.html');
    expect(fileNameFromContentDisposition("attachment; filename*=UTF-8''%ff%fe; filename=\"foo.html\"")).toBe('foo.html');
  });

  it('reads what the API writes, accents and composed names included', () => {
    expect(
      fileNameFromContentDisposition(
        "attachment; filename=\"Declaraci_n de junio 100_.txt\"; filename*=UTF-8''Declaraci%C3%B3n%20de%20junio%20100%25.txt",
      ),
    ).toBe('Declaración de junio 100%.txt');
    expect(fileNameFromContentDisposition("attachment; filename=\"2026_0001.pdf\"; filename*=UTF-8''2026_0001.pdf")).toBe('2026_0001.pdf');
    expect(
      fileNameFromContentDisposition("inline; filename=\"_factura_.pdf\"; filename*=UTF-8''%22factura%22.pdf"),
    ).toBe('"factura".pdf');
    expect(
      fileNameFromContentDisposition("attachment; filename=\"'quote'd()*.pdf\"; filename*=UTF-8''%27quote%27d%28%29%2A.pdf"),
    ).toBe("'quote'd()*.pdf");
  });

  it.each([null, undefined, '', 'attachment', 'inline', 'attachment; filename=', 'attachment; filename=""', 'attachment; size=12'])(
    'names nothing in %p',
    (header) => {
      expect(fileNameFromContentDisposition(header)).toBeNull();
    },
  );
});
