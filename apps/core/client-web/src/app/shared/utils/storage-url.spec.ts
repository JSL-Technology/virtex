import { storageUrl } from './storage-url';
import { environment } from '../../../environments/environment';

describe('storageUrl', () => {
  // environment.apiUrl is 'http://localhost:3000/api/v1' in tests, so uploads resolve to :3000.
  const origin = new URL(environment.apiUrl, 'http://localhost').origin;

  it('resolves a root-relative upload path against the API origin, not the page origin', () => {
    // The bug: <img src="/uploads/…"> hit the SPA (:4200) and 404'd. It must point at the API.
    expect(storageUrl('/uploads/avatars/abc.png')).toBe(`${origin}/uploads/avatars/abc.png`);
  });

  it('leaves an already-absolute URL untouched (e.g. a social sign-in avatar)', () => {
    expect(storageUrl('https://cdn.example.com/a.png')).toBe('https://cdn.example.com/a.png');
  });

  it('leaves an inline data preview untouched (a freshly picked file)', () => {
    expect(storageUrl('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
  });

  it('returns null for empty, nullish or non-string values', () => {
    expect(storageUrl(null)).toBeNull();
    expect(storageUrl(undefined)).toBeNull();
    expect(storageUrl('')).toBeNull();
    expect(storageUrl(new ArrayBuffer(8))).toBeNull();
  });
});
