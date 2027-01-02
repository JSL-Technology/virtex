import * as crypto from 'node:crypto';
import type { LoadedCertificate } from '../services/certificate-vault.service';

/**
 * A real RSA key and a real self-signed X.509 over it, generated when asked for. Never a fixture on
 * disk: a committed private key is a committed private key, whatever it was generated for.
 *
 * `node-forge` is already a dependency and builds certificates directly; the certificate is parsed
 * by the same library the vault parses with.
 */
export function selfSignedCertificate(
  publicKey: crypto.KeyObject,
  privateKey: crypto.KeyObject,
): string {
  const forge = require('node-forge') as typeof import('node-forge');
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.publicKeyFromPem(
    publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  );
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date('2026-01-01T00:00:00Z');
  cert.validity.notAfter = new Date('2030-01-01T00:00:00Z');
  const attrs = [{ name: 'commonName', value: 'VIRTEX PRUEBAS' }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(
    forge.pki.privateKeyFromPem(
      privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    ),
    forge.md.sha256.create(),
  );
  return forge.pki.certificateToPem(cert);
}

/** A signing certificate as the vault loads one: the key in PKCS#8 and the certificate over it. */
export function testSigningCertificate(): LoadedCertificate {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  return {
    privateKeyPem: privateKey
      .export({ type: 'pkcs8', format: 'pem' })
      .toString(),
    certificatePem: selfSignedCertificate(publicKey, privateKey),
  };
}

/** The same material as a PKCS#12, the form the vault stores and parses (`CertificateVaultService.load`). */
export function pkcs12Of(
  certificate: LoadedCertificate,
  password: string,
): Buffer {
  const forge = require('node-forge') as typeof import('node-forge');
  const asn1 = forge.pkcs12.toPkcs12Asn1(
    forge.pki.privateKeyFromPem(certificate.privateKeyPem),
    forge.pki.certificateFromPem(certificate.certificatePem),
    password,
    { algorithm: '3des' },
  );
  return Buffer.from(forge.asn1.toDer(asn1).getBytes(), 'binary');
}
