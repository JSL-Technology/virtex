import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pemOf } from './pem-source';

describe('pemOf', () => {
  const pem = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n';

  it('is the certificate itself or the path of its file', () => {
    const directory = mkdtempSync(join(tmpdir(), 'ca-'));
    try {
      const file = join(directory, 'ca.pem');
      writeFileSync(file, pem);
      expect(pemOf(file)).toBe(pem);
      expect(pemOf(pem)).toBe(pem);
    } finally {
      rmSync(directory, { recursive: true });
    }
  });

  it('fails on a path that leads nowhere, rather than go on without checking', () => {
    expect(() => pemOf('/no/such/ca.pem')).toThrow(/ENOENT/);
  });
});
