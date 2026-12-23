import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sslCa } from './ssl-ca';

describe('DB_SSL_CA', () => {
  const pem = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n';

  it('is the certificate itself or the path of its file', () => {
    const directory = mkdtempSync(join(tmpdir(), 'ca-'));
    try {
      const file = join(directory, 'ca.pem');
      writeFileSync(file, pem);
      expect(sslCa(file)).toBe(pem);
      expect(sslCa(pem)).toBe(pem);
    } finally {
      rmSync(directory, { recursive: true });
    }
  });

  it('fails on a path that leads nowhere, rather than connect without checking', () => {
    expect(() => sslCa('/no/such/ca.pem')).toThrow(/ENOENT/);
  });
});
