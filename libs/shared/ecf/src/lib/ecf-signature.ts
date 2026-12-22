import { withDgiiCharacterReferences } from './dgii-references';
import { canonicalXml } from './xml';

/**
 * The enveloped XMLDSig signature the DGII mandates, for a signer that only offers an RSA operation:
 * a browser's WebCrypto key that cannot be exported.
 *
 * The profile is the one `EcfSignerService` documents on the server (RSA-SHA256, SHA-256, inclusive
 * C14N, one reference to the whole document with the enveloped-signature transform alone, X509Data).
 * RSASSA-PKCS1-v1_5 is deterministic, so for the same key and document both produce the same bytes,
 * and a test holds them to it.
 */
const DSIG = 'http://www.w3.org/2000/09/xmldsig#';

export interface EcfSigningKey {
  /** The leaf certificate, DER in base64 on one line, as `X509Certificate` carries it. */
  certificate: string;
  /** RSASSA-PKCS1-v1_5 with SHA-256 over these bytes. */
  sign(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array>;
  /** SHA-256 of these bytes. */
  digest(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array>;
}

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** The text's bytes in a buffer of their own, which is what WebCrypto takes. */
function utf8(text: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(new TextEncoder().encode(text));
}

/**
 * Signs a document {@link serializeXml} wrote, appending `<Signature>` as the last child of its root.
 */
export async function signEcfXml(xml: string, key: EcfSigningKey): Promise<string> {
  const digest = base64(await key.digest(utf8(canonicalXml(xml))));
  const signedInfo = (open: string) =>
    `${open}<CanonicalizationMethod Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"/>` +
    '<SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/>' +
    `<Reference URI=""><Transforms><Transform Algorithm="${DSIG}enveloped-signature"/></Transforms>` +
    '<DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/>' +
    `<DigestValue>${digest}</DigestValue></Reference></SignedInfo>`;
  // Canonicalised alone, SignedInfo states the namespace it inherits from Signature, and its empty
  // elements are written as pairs of tags.
  const canonical = signedInfo(`<SignedInfo xmlns="${DSIG}">`).replace(/<(\w+)( [^<>]*)\/>/g, '<$1$2></$1>');
  const value = base64(await key.sign(utf8(canonical)));
  const signature =
    `<Signature xmlns="${DSIG}">${signedInfo('<SignedInfo>')}<SignatureValue>${value}</SignatureValue>` +
    `<KeyInfo><X509Data><X509Certificate>${key.certificate}</X509Certificate></X509Data></KeyInfo></Signature>`;
  const end = xml.lastIndexOf('</');
  if (end < 0) throw new Error('The document to sign has no content');
  return withDgiiCharacterReferences(xml.slice(0, end) + signature + xml.slice(end));
}

/**
 * Código de seguridad: the DGII defines it as the first 6 characters of the document's
 * SignatureValue. It is printed, and part of the QR. Null for a document without a signature.
 */
export function securityCodeOf(signedXml: string): string | null {
  const value = /<(?:[\w-]+:)?SignatureValue[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?SignatureValue>/.exec(signedXml)?.[1];
  return value === undefined ? null : value.replace(/\s+/g, '').substring(0, 6);
}
