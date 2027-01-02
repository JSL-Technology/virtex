import * as crypto from 'node:crypto';

/** What an authorisation of folios is for, as a test states it. */
export interface AuthorisationFileOptions {
  /** The issuer's RUT as the SII writes it, `12345678-9`. */
  rut: string;
  documentType?: string;
  from?: number;
  to?: number;
  authorisedOn?: string;
  /** The company name the SII wrote in `RS`, in ISO-8859-1 characters. */
  name?: string;
  /** A key other than the pair of `RSAPK`, for the test of a file whose two halves differ. */
  privateKeyOf?: crypto.KeyObject;
}

/** A test authorisation, and the key that seals its timbres. */
export interface AuthorisationFile {
  xml: string;
  privateKeyPem: string;
  publicKey: crypto.KeyObject;
}

/**
 * An `AUTORIZACION` file shaped as the SII delivers one (Instructivo Emisión DTE, Figura A.5):
 *
 * - the `CAF` with its `DA` and the SII's `FRMA`;
 * - then, outside it, the range's private key `RSASK` and its public half `RSAPUBK`;
 * - one element to a line, indented;
 * - the modulus in base64 broken at 64 characters.
 *
 * The test's `FRMA` is a signature of its own key, since the SII's keys are the SII's.
 */
export function authorisationFile(
  options: AuthorisationFileOptions,
): AuthorisationFile {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 1024,
    publicExponent: 3,
  });
  const jwk = publicKey.export({ format: 'jwk' });
  const modulus = Buffer.from(jwk.n ?? '', 'base64url').toString('base64');
  const exponent = Buffer.from(jwk.e ?? '', 'base64url').toString('base64');
  const da = [
    '<DA>',
    `<RE>${options.rut}</RE>`,
    `<RS>${options.name ?? 'EMPRESA DE PRUEBA SPA'}</RS>`,
    `<TD>${options.documentType ?? '33'}</TD>`,
    `<RNG><D>${options.from ?? 1}</D><H>${options.to ?? 100}</H></RNG>`,
    `<FA>${options.authorisedOn ?? '2026-01-15'}</FA>`,
    `<RSAPK><M>${modulus.match(/.{1,64}/g)?.join('\n')}</M><E>${exponent}</E></RSAPK>`,
    '<IDK>100</IDK>',
    '</DA>',
  ].join('\n');
  const seal = crypto
    .createSign('RSA-SHA1')
    .update(da.replace(/>\s+</g, '><'), 'latin1')
    .sign(privateKey)
    .toString('base64');
  const sealingKey = options.privateKeyOf ?? privateKey;
  const privateKeyPem = sealingKey
    .export({ type: 'pkcs1', format: 'pem' })
    .toString();
  const xml = [
    '<?xml version="1.0"?>',
    '<AUTORIZACION>',
    '<CAF version="1.0">',
    da,
    `<FRMA algoritmo="SHA1withRSA">${seal}</FRMA>`,
    '</CAF>',
    `<RSASK>${privateKeyPem}</RSASK>`,
    `<RSAPUBK>${crypto.createPublicKey(sealingKey).export({ type: 'spki', format: 'pem' }).toString()}</RSAPUBK>`,
    '</AUTORIZACION>',
  ].join('\n  ');
  return { xml, privateKeyPem, publicKey: crypto.createPublicKey(sealingKey) };
}
