import { isObjectKey, keyExtension, newObjectKey, sanitizeSubPath } from './object-keys';

/**
 * How every driver names objects. A key reaches storage from database rows and, through a signed
 * link, from a URL: what it may contain is what decides whether it can ever name something outside
 * the store.
 */
describe('Object keys', () => {
  describe('sanitizeSubPath', () => {
    it('keeps letters, digits, `_` and `-` in segments joined by `/`', () => {
      expect(sanitizeSubPath('avatars/7b1c-user_1')).toBe('avatars/7b1c-user_1');
    });

    it('cannot produce an absolute path or a step out of the store', () => {
      expect(sanitizeSubPath('/etc/passwd')).toBe('etc/passwd');
      expect(sanitizeSubPath('../../secrets')).toBe('secrets');
      expect(sanitizeSubPath('logos/../../org')).toBe('logos/org');
      expect(sanitizeSubPath('a//b///c/')).toBe('a/b/c');
    });

    it('drops every other character, and falls back to `misc` when nothing is left', () => {
      expect(sanitizeSubPath('fac tu.ras/2026:01')).toBe('facturas/202601');
      expect(sanitizeSubPath('../..')).toBe('misc');
      expect(sanitizeSubPath('')).toBe('misc');
      expect(sanitizeSubPath(undefined)).toBe('misc');
      expect(sanitizeSubPath(null)).toBe('misc');
    });
  });

  describe('keyExtension', () => {
    it('is the short alphanumeric extension, lower-cased', () => {
      expect(keyExtension('Foto.JPG')).toBe('.jpg');
      expect(keyExtension('logo.png')).toBe('.png');
      expect(keyExtension('archive.tar.gz')).toBe('.gz');
    });

    it('is nothing for a name with none, or one that is not short and alphanumeric', () => {
      expect(keyExtension('README')).toBe('');
      expect(keyExtension('x.ph%p')).toBe('');
      expect(keyExtension('x.abcdefghijk')).toBe('');
      expect(keyExtension('.env')).toBe('');
      expect(keyExtension(undefined)).toBe('');
    });
  });

  describe('newObjectKey', () => {
    it('is `<subPath>/<milliseconds>-<128 random bits>.<ext>`, and a key this module accepts', () => {
      const key = newObjectKey('logos/org-1', 'Logo.PNG', 1_780_000_000_000);
      expect(key).toMatch(/^logos\/org-1\/1780000000000-[0-9a-f]{32}\.png$/);
      expect(isObjectKey(key)).toBe(true);
    });

    it('is never the same twice, even in the same millisecond', () => {
      const keys = new Set(Array.from({ length: 50 }, () => newObjectKey('a', 'f.txt', 1)));
      expect(keys.size).toBe(50);
    });

    it('sanitises the sub-path it is given', () => {
      expect(newObjectKey('../../etc', 'passwd')).toMatch(/^etc\/\d+-[0-9a-f]{32}$/);
    });
  });

  describe('isObjectKey', () => {
    it('accepts keys written before this module: upper-case extension, 64 random bits', () => {
      expect(isObjectKey('avatars/user-1/1712345678901-0123456789abcdef.JPG')).toBe(true);
      expect(isObjectKey('avatars/1712345678901-0123456789abcdef.png')).toBe(true);
    });

    it('refuses anything a driver could not have made', () => {
      for (const key of [
        '',
        '1712345678901-0123456789abcdef.png', // no grouping segment
        '/avatars/1712345678901-0123456789abcdef.png',
        'avatars/../1712345678901-0123456789abcdef.png',
        'avatars/./1712345678901-0123456789abcdef.png',
        'avatars//1712345678901-0123456789abcdef.png',
        'avatars/1712345678901-0123456789ABCDEF.png', // upper-case random part
        'avatars/1712345678901-0123456789abcde.png', // fewer than 64 bits
        'avatars/17123-0123456789abcdef.png', // not a millisecond timestamp
        'avatars/1712345678901-0123456789abcdef.png.exe',
        'avatars/1712345678901-0123456789abcdef.p%g',
        'avatars\\1712345678901-0123456789abcdef.png',
        'avatars/1712345678901-0123456789abcdef.png\n',
      ]) {
        expect({ key, accepted: isObjectKey(key) }).toEqual({ key, accepted: false });
      }
    });

    it('refuses a key longer than the column that holds it', () => {
      const long = `${'a/'.repeat(250)}1712345678901-0123456789abcdef.png`;
      expect(long.length).toBeGreaterThan(512);
      expect(isObjectKey(long)).toBe(false);
    });
  });
});
