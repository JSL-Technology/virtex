import { createCipheriv, randomBytes, scryptSync } from 'crypto';
import { blindIndex, encryptedColumnTransformer as column, SEALED_COLUMN_PATTERN } from './encrypted-column.transformer';

/**
 * The column cipher for personal data: one shape, a key ring, and no key but the configured secret.
 *
 * Each of the three behaviours it had before is pinned here by the case that showed it:
 *   - after a rotation (`ENCRYPTION_SECRET` the new secret, `ENCRYPTION_SECRET_PREVIOUS` the old one)
 *     every stored value failed to open, because the format named the key and nothing wrote `v0`;
 *   - a plaintext cédula in the column read back as if it had been sealed;
 *   - without `ENCRYPTION_SECRET`, development sealed under a key literal written in the source.
 */
describe('encryptedColumnTransformer', () => {
  const A = 'secret-A-'.padEnd(40, 'a');
  const B = 'secret-B-'.padEnd(40, 'b');
  const C = 'secret-C-'.padEnd(40, 'c');
  const saved = { ...process.env };

  const configure = (secret: string | undefined, previous?: string) => {
    if (secret === undefined) delete process.env['ENCRYPTION_SECRET'];
    else process.env['ENCRYPTION_SECRET'] = secret;
    if (previous === undefined) delete process.env['ENCRYPTION_SECRET_PREVIOUS'];
    else process.env['ENCRYPTION_SECRET_PREVIOUS'] = previous;
  };
  const seal = (value: string) => column.to(value) as string;
  const open = (value: string | null) => column.from(value) as string | null;

  afterEach(() => {
    process.env = { ...saved };
  });

  it('seals in the one shape the column admits, differently every time, and opens it', () => {
    configure(A);
    const sealed = seal('001-1234567-8');
    expect(sealed).toMatch(new RegExp(SEALED_COLUMN_PATTERN));
    expect(seal('001-1234567-8')).not.toBe(sealed);
    expect(open(sealed)).toBe('001-1234567-8');
  });

  it('keeps an absent value absent', () => {
    configure(A);
    expect(column.to(null)).toBeNull();
    expect(column.to(undefined)).toBeNull();
    expect(column.to('')).toBeNull();
    expect(open(null)).toBeNull();
  });

  it('opens what the previous secret sealed, rotation after rotation, and seals under the current one', () => {
    configure(A);
    const underA = seal('001-1234567-8');

    configure(B, A);
    expect(open(underA)).toBe('001-1234567-8');
    const underB = seal('001-1234567-8');

    configure(C, B);
    expect(open(underB)).toBe('001-1234567-8');
    // A has left the ring: what it sealed and was never re-sealed no longer opens.
    expect(() => open(underA)).toThrow(/no key in the ring/);
  });

  it('refuses a value that is not sealed, instead of returning it as if it were', () => {
    configure(A);
    expect(() => open('001-1234567-8')).toThrow(/not sealed/);
    expect(() => open('')).toThrow(/not sealed/);
  });

  it('refuses the unversioned three-part shape, though the key would open it', () => {
    configure(A);
    const key = scryptSync(A, 'virtex-pii-column-salt', 32);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([cipher.update('001-1234567-8', 'utf8'), cipher.final()]);
    const unversioned = [iv, data, cipher.getAuthTag()].map((part) => part.toString('base64url')).join('.');
    expect(() => open(unversioned)).toThrow(/not sealed/);
  });

  it('refuses a tampered value', () => {
    configure(A);
    const [format, iv, data, tag] = seal('001-1234567-8').split('.');
    const flipped = Buffer.from(data, 'base64url');
    flipped[0] ^= 0xff;
    expect(() => open([format, iv, flipped.toString('base64url'), tag].join('.'))).toThrow(/no key in the ring/);
  });

  it('seals under no key but the configured secret, in development too', () => {
    configure(undefined);
    process.env['NODE_ENV'] = 'development';
    expect(() => seal('001-1234567-8')).toThrow(/ENCRYPTION_SECRET is required/);
    expect(() => blindIndex('001-1234567-8')).toThrow(/ENCRYPTION_SECRET is required/);
  });

  it('fingerprints a value the same way under one key, and differently under another', () => {
    configure(A);
    const underA = blindIndex(' 001-1234567-8 ');
    expect(blindIndex('001-1234567-8')).toBe(underA);
    configure(B, A);
    expect(blindIndex('001-1234567-8')).not.toBe(underA);
  });
});
