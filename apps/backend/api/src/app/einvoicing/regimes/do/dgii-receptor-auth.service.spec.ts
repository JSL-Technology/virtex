import { readFileSync, writeFileSync, mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { CertificateVaultService } from '../../services/certificate-vault.service';
import { DgiiReceptorAuthService, RECEPTOR_SEED_TTL_MS } from './dgii-receptor-auth.service';
import { EcfSignerService } from './ecf-signer.service';

/**
 * The receptor's authentication service on its own: the seed proves itself, lives five minutes,
 * is spent once, and the certificate that signs it must chain to an authority the deployment
 * trusts for DO.
 */
describe('DgiiReceptorAuthService', () => {
  const FIXTURES = join(__dirname, '../../../../../../../../tools/fixtures/signing-certificates');
  const RECEPTOR = '101010632';
  const vault = new CertificateVaultService({ get: () => undefined } as never);
  const signer = new EcfSignerService();
  const caller = vault.parsePkcs12(readFileSync(join(FIXTURES, 'test-ecf-do-131190317.p12')), 'virtex-pruebas');
  const other = vault.parsePkcs12(readFileSync(join(FIXTURES, 'test-ecf-do-130456781.p12')), 'virtex-pruebas');

  const make = (settings: Record<string, string> = {}) => {
    const claimed = new Set<string>();
    const config = {
      get: (key: string) => settings[key],
      getOrThrow: () => 'secreto-de-prueba-para-tokens-de-receptor-0123456789',
    };
    const cache = { claimOnce: async (key: string) => (claimed.has(key) ? false : (claimed.add(key), true)) };
    return new DgiiReceptorAuthService(config as never, signer, cache as never);
  };

  it('refuses a seed signed after its five minutes', async () => {
    const auth = make();
    const issued = Date.now();
    const seed = signer.sign(auth.seed(RECEPTOR, issued), caller, 'SemillaModel');
    await expect(auth.exchange(RECEPTOR, seed, issued + RECEPTOR_SEED_TTL_MS + 1)).rejects.toMatchObject({
      messageKey: 'einvoicing.do.receptor_auth_seed_expired',
    });
    await expect(auth.exchange(RECEPTOR, seed, issued + RECEPTOR_SEED_TTL_MS - 1)).resolves.toHaveProperty('token');
  });

  it('refuses a seed another deployment issued (another key)', async () => {
    const theirs = new DgiiReceptorAuthService(
      { get: () => undefined, getOrThrow: () => 'otro-secreto-de-otra-instalacion-0123456789' } as never,
      signer,
      { claimOnce: async () => true } as never,
    );
    const seed = signer.sign(theirs.seed(RECEPTOR), caller, 'SemillaModel');
    await expect(make().exchange(RECEPTOR, seed)).rejects.toMatchObject({ messageKey: 'einvoicing.do.receptor_auth_seed_unknown' });
  });

  it('refuses a caller whose certificate does not chain to a trusted authority', async () => {
    // The trust store holds some other certificate: the caller's does not chain to it.
    const dir = mkdtempSync(join(tmpdir(), 'receptor-trust-'));
    const bundle = join(dir, 'do.pem');
    writeFileSync(bundle, other.certificatePem);
    const auth = make({ SIGNING_TRUSTED_CA_BUNDLE_DO: bundle });
    const seed = signer.sign(auth.seed(RECEPTOR), caller, 'SemillaModel');
    await expect(auth.exchange(RECEPTOR, seed)).rejects.toMatchObject({
      messageKey: 'einvoicing.do.receptor_auth_certificate_untrusted',
    });
  });

  it('refuses a document that is not a seed, or carries two values', async () => {
    const auth = make();
    await expect(auth.exchange(RECEPTOR, '<ECF><valor>x</valor></ECF>')).rejects.toMatchObject({
      messageKey: 'einvoicing.do.receptor_seed_unreadable',
    });
    const doubled = auth.seed(RECEPTOR).replace('</SemillaModel>', '<valor>AAAA</valor></SemillaModel>');
    await expect(auth.exchange(RECEPTOR, signer.sign(doubled, caller, 'SemillaModel'))).rejects.toMatchObject({
      messageKey: 'einvoicing.do.receptor_seed_unreadable',
    });
  });

  it('issues a token only its own receptor accepts, and only until it expires', async () => {
    const auth = make();
    const { token } = await auth.exchange(RECEPTOR, signer.sign(auth.seed(RECEPTOR), caller, 'SemillaModel'));
    await expect(auth.assertAuthorized(RECEPTOR, `Bearer ${token}`)).resolves.toBeUndefined();
    await expect(auth.assertAuthorized(RECEPTOR, `bearer ${token}`)).resolves.toBeUndefined();
    await expect(auth.assertAuthorized('130456781', `Bearer ${token}`)).rejects.toMatchObject({
      messageKey: 'einvoicing.do.receptor_token_invalid',
    });
    await expect(auth.assertAuthorized(RECEPTOR, token)).rejects.toMatchObject({ messageKey: 'einvoicing.do.receptor_token_required' });

    const past = Date.now() - 2 * 3_600_000;
    const old = await auth.exchange(RECEPTOR, signer.sign(auth.seed(RECEPTOR, past), caller, 'SemillaModel'), past + 1_000);
    await expect(auth.assertAuthorized(RECEPTOR, `Bearer ${old.token}`)).rejects.toMatchObject({
      messageKey: 'einvoicing.do.receptor_token_invalid',
    });
  });
});
