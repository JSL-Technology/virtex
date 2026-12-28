import { readFileSync } from 'fs';
import { join } from 'path';
import { CertificateVaultService } from './certificate-vault.service';
import { DgiiReceptorService } from '../regimes/do/dgii-receptor.service';
import { SigningCertificate } from '../entities/signing-certificate.entity';
import { environmentWith, type Variables } from '../../config/testing/environment';

/** Audit 2026-12-12, H-03: the receptor must not pay scrypt + PKCS#12 on every public request. */
describe('decrypted certificates are kept, and the receptor has a global ceiling', () => {
  const FIXTURES = join(__dirname, '../../../../../../../tools/fixtures/signing-certificates');
  const vaultWith = (more: Variables = {}) =>
    new CertificateVaultService(environmentWith({ SIGNING_CERT_ENCRYPTION_KEY: 'clave-de-prueba-para-certificados', ...more }));
  const vault = vaultWith();
  const stored = async (): Promise<Pick<SigningCertificate, 'encryptedPfx' | 'encryptedPassword'>> => ({
    encryptedPfx: await vault.encrypt(readFileSync(join(FIXTURES, 'test-ecf-do-131190316.p12'))),
    encryptedPassword: await vault.encrypt('virtex-pruebas'),
  });

  afterEach(() => vault.clearCache());

  it('parses a stored certificate once, and again when it is replaced', async () => {
    const parse = jest.spyOn(vault, 'parsePkcs12');
    const first = await stored();
    const a = await vault.load(first);
    const b = await vault.load(first);
    expect(b).toBe(a);
    expect(parse).toHaveBeenCalledTimes(1);

    await vault.load(await stored()); // a new upload is a new ciphertext: never served from the old entry
    expect(parse).toHaveBeenCalledTimes(2);
    parse.mockRestore();
  });

  it('keeps nothing when the cache is turned off', async () => {
    const forgetful = vaultWith({ SIGNING_CERT_CACHE_TTL_SECONDS: '0' });
    const parse = jest.spyOn(forgetful, 'parsePkcs12');
    const cert = await stored();
    await forgetful.load(cert);
    await forgetful.load(cert);
    expect(parse).toHaveBeenCalledTimes(2);
    parse.mockRestore();
  });

  it('refuses past the per-minute ceiling across every caller, and admits again once it slides', () => {
    const Ctor = DgiiReceptorService as unknown as new (...args: unknown[]) => { admit(now?: number): void };
    const receptor = new Ctor(
      ...Array.from({ length: 10 }, () => null),
      environmentWith({ RECEPTOR_GLOBAL_LIMIT_PER_MINUTE: '10' }),
    );
    const t0 = 1_800_000_000_000;
    for (let i = 0; i < 10; i++) receptor.admit(t0 + i * 100);
    expect(() => receptor.admit(t0 + 2_000)).toThrow(expect.objectContaining({ messageKey: 'einvoicing.do.receptor_busy' }));
    expect(() => receptor.admit(t0 + 61_000)).not.toThrow();
  });
});
