import { generateKeyPairSync, randomBytes } from 'node:crypto';
import * as forge from 'node-forge';

/**
 * A self-signed PKCS#12 for one holder, made when the suite asks for it.
 *
 * The same certificate `tools/dev/generate-test-ecf-certificate.mjs` writes to disk, and accepted
 * on the same terms: only in development or test, with `SIGNING_ALLOW_TEST_CERTIFICATES=true`
 * (`CertificateVaultService.testCertificatesAllowed`). The holder's identifier goes where a
 * certification authority writes it: the subject's `serialNumber` (2.5.4.5) and, for a company,
 * `organizationIdentifier` (2.5.4.97) as `VAT<CC>-<id>`. That is what the upload and the signer
 * compare with the company's identifier.
 *
 * A suite whose company has an identifier of its own (`createTestTaxpayer`) signs with this, not
 * with a file named after somebody else's identifier.
 */
export interface TestSigningCertificateOptions {
  country: string;
  taxId: string;
  name: string;
  /** A person the company authorised, not the company: `IDC<CC>-<id>` and no organization. */
  person?: boolean;
  password: string;
  /** The first day it is valid. Defaults to a year back, so documents dated last year can be signed. */
  notBefore?: Date;
  /** The last day it is valid. Defaults to ten years ahead, as the files on disk. */
  notAfter?: Date;
}

const DAY_MS = 86_400_000;

export function testSigningCertificate(
  options: TestSigningCertificateOptions,
): Buffer {
  const country = options.country.toUpperCase();
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.publicKeyFromPem(
    publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  );
  cert.serialNumber = `01${randomBytes(15).toString('hex')}`;
  cert.validity.notBefore =
    options.notBefore ?? new Date(Date.now() - 365 * DAY_MS);
  cert.validity.notAfter =
    options.notAfter ?? new Date(Date.now() + 3650 * DAY_MS);

  const subject: forge.pki.CertificateField[] = [
    { name: 'commonName', value: options.name },
    { shortName: 'C', value: country },
    { shortName: 'OU', value: 'PRUEBAS - NO VALIDO ANTE LA AUTORIDAD FISCAL' },
    {
      type: '2.5.4.5',
      value: options.person ? `IDC${country}-${options.taxId}` : options.taxId,
    },
  ];
  if (!options.person) {
    subject.push({ name: 'organizationName', value: options.name });
    subject.push({ type: '2.5.4.97', value: `VAT${country}-${options.taxId}` });
  }
  cert.setSubject(subject);
  cert.setIssuer(subject);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, nonRepudiation: true },
  ]);
  const key = forge.pki.privateKeyFromPem(
    privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  );
  cert.sign(key, forge.md.sha256.create());

  const p12 = forge.pkcs12.toPkcs12Asn1(key, [cert], options.password, {
    algorithm: '3des',
    friendlyName: options.name,
  });
  return Buffer.from(forge.asn1.toDer(p12).getBytes(), 'binary');
}
