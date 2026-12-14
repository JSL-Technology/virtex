import { entryKeyOfRequest } from './entry-request-key';

describe('the key a manual entry posted over HTTP carries', () => {
  it('is the request key in a namespace of its own', () => {
    expect(entryKeyOfRequest(' abc-123 ')).toBe('http:abc-123');
  });

  it('never meets a key the product writes for itself', () => {
    expect(entryKeyOfRequest('invoice:9:revenue')).toBe('http:invoice:9:revenue');
  });

  it('is absent without a header', () => {
    expect(entryKeyOfRequest(undefined)).toBeUndefined();
    expect(entryKeyOfRequest('   ')).toBeUndefined();
  });

  it('fits the column, as a digest, when the header is long', () => {
    const long = 'k'.repeat(300);
    const key = entryKeyOfRequest(long)!;
    expect(key.length).toBeLessThanOrEqual(200);
    expect(key).toMatch(/^http:sha256:[0-9a-f]{64}$/);
    expect(entryKeyOfRequest(long)).toBe(key);
  });
});
