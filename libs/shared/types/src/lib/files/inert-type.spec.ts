import { inertType } from './inert-type';

describe('inertType', () => {
  it('keeps the raster images and PDF, whatever their case and parameters', () => {
    expect(inertType('image/png')).toBe('image/png');
    expect(inertType('IMAGE/JPEG')).toBe('image/jpeg');
    expect(inertType('application/pdf; name="factura.pdf"')).toBe('application/pdf');
    for (const type of ['image/webp', 'image/gif', 'image/avif']) expect(inertType(type)).toBe(type);
  });

  it('refuses every type a browser renders as a page, and every type it does not know', () => {
    for (const type of ['text/html', 'image/svg+xml', 'application/xhtml+xml', 'text/xml', 'application/xml', 'text/javascript', 'application/octet-stream', 'text/plain', '', 'image/png-but-not', 'xapplication/pdf']) {
      expect(inertType(type)).toBeNull();
    }
    expect(inertType(null)).toBeNull();
    expect(inertType(undefined)).toBeNull();
  });
});
