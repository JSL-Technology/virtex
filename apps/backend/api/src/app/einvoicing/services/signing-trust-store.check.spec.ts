import * as forge from 'node-forge';
import { blockingProblems, inspectTrustStores, requiredStores, SigningTrustStoreCheck } from './signing-trust-store.check';

/** The signing trust stores at boot (audit 2026-12-12, N-05). */
describe('signing trust store check', () => {
  const NOW = new Date('2026-12-12T00:00:00Z');

  function pem(notAfter: string): string {
    const keys = forge.pki.rsa.generateKeyPair(512);
    const cert = forge.pki.createCertificate();
    cert.publicKey = keys.publicKey;
    cert.serialNumber = '01';
    cert.validity.notBefore = new Date('2025-01-01T00:00:00Z');
    cert.validity.notAfter = new Date(notAfter);
    cert.setSubject([{ name: 'commonName', value: 'CA' }]);
    cert.setIssuer([{ name: 'commonName', value: 'CA' }]);
    cert.sign(keys.privateKey, forge.md.sha256.create());
    return forge.pki.certificateToPem(cert);
  }
  const good = `# comment\n${pem('2040-01-01T00:00:00Z')}${pem('2027-01-15T00:00:00Z')}`;
  const stale = pem('2026-01-01T00:00:00Z');
  const files: Record<string, string> = { '/trust/do.pem': good, '/trust/stale.pem': stale, '/trust/empty.pem': '# nothing' };
  const readFile = (path: string) => {
    if (!(path in files)) throw new Error(`ENOENT: ${path}`);
    return files[path];
  };

  it('requires DO in production unless the deployment says otherwise, and nothing elsewhere', () => {
    expect(requiredStores(undefined, true)).toEqual(['DO']);
    expect(requiredStores(undefined, false)).toEqual([]);
    expect(requiredStores('none', true)).toEqual([]);
    expect(requiredStores('do, mx', true)).toEqual(['DO', 'MX']);
  });

  it('reports what each store holds and its nearest expiry', () => {
    const reports = inspectTrustStores((key) => ({ SIGNING_TRUSTED_CA_BUNDLE_DO: '/trust/do.pem' } as Record<string, string>)[key], {
      now: NOW,
      required: ['DO'],
      readFile,
    });
    const dominican = reports.find((report) => report.country === 'DO');
    expect(dominican).toMatchObject({ path: '/trust/do.pem', certificates: 2, inForce: 2, problem: null });
    expect(dominican?.nearestExpiry?.toISOString()).toBe('2027-01-15T00:00:00.000Z');
    expect(blockingProblems(reports, ['DO'])).toEqual([]);
  });

  it('takes the store as text too, for a container with no file, and names it by its variable', () => {
    const inspect = (value: string) =>
      inspectTrustStores((key) => (key === 'SIGNING_TRUSTED_CA_BUNDLE_DO' ? value : undefined), {
        now: NOW,
        required: ['DO'],
        readFile: () => {
          throw new Error('there is no file to read');
        },
      });
    const reports = inspect(good);
    expect(blockingProblems(reports, ['DO'])).toEqual([]);
    // What reaches the log is where it came from, not the certificates.
    expect(reports.find((report) => report.country === 'DO')).toMatchObject({ path: 'SIGNING_TRUSTED_CA_BUNDLE_DO', certificates: 2, inForce: 2, problem: null });
    // Fails closed as a file does.
    expect(blockingProblems(inspect(stale), ['DO'])).toEqual([expect.objectContaining({ country: 'DO', problem: 'all_expired' })]);
  });

  it.each([
    [undefined, 'not_configured'],
    ['/trust/missing.pem', 'unreadable'],
    ['/trust/empty.pem', 'empty'],
    ['/trust/stale.pem', 'all_expired'],
  ])('blocks a required store at %s (%s)', (path, problem) => {
    const read = (key: string) => (key === 'SIGNING_TRUSTED_CA_BUNDLE_DO' ? path : undefined);
    const reports = inspectTrustStores(read, { now: NOW, required: ['DO'], readFile });
    expect(blockingProblems(reports, ['DO'])).toEqual([expect.objectContaining({ country: 'DO', problem })]);
    // Not required: an absent store is fine, a configured one that cannot be used is not.
    const optional = blockingProblems(inspectTrustStores(read, { now: NOW, readFile }), []);
    expect(optional.length).toBe(problem === 'not_configured' ? 0 : 1);
  });

  it('refuses to start a real deployment without the store, and only logs in development', () => {
    const original = process.env['NODE_ENV'];
    const check = (nodeEnv: string | undefined, env: Record<string, string> = {}) => {
      if (nodeEnv === undefined) delete process.env['NODE_ENV'];
      else process.env['NODE_ENV'] = nodeEnv;
      return () => new SigningTrustStoreCheck({ get: (key: string) => env[key] } as never).onApplicationBootstrap();
    };
    try {
      expect(check('production')).toThrow(/Signing trust store missing or unusable for DO \(not_configured\)/);
      // Staging, or a NODE_ENV nobody set, is a real deployment: it signs too.
      expect(check('staging')).toThrow(/not_configured/);
      expect(check(undefined)).toThrow(/not_configured/);
      expect(check('production', { SIGNING_TRUST_STORES_REQUIRED: 'none' })).not.toThrow();
      expect(check('development')).not.toThrow();
    } finally {
      process.env['NODE_ENV'] = original;
    }
  });
});
