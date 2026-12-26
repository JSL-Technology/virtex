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

/** What a signature adds to a document: all of it that is not fixed by the profile. */
export interface EcfSignatureParts {
  /** SHA-256 of the document's canonical form, base64. */
  digest: string;
  /** The `SignatureValue`, base64. */
  value: string;
  /** The signer's certificate, DER in base64 on one line. */
  certificate: string;
}

function signedInfoOf(digest: string, open: string): string {
  return (
    `${open}<CanonicalizationMethod Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"/>` +
    '<SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/>' +
    `<Reference URI=""><Transforms><Transform Algorithm="${DSIG}enveloped-signature"/></Transforms>` +
    '<DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/>' +
    `<DigestValue>${digest}</DigestValue></Reference></SignedInfo>`
  );
}

/** What the digest of a document is taken over. */
export function ecfDigestInput(xml: string): Uint8Array<ArrayBuffer> {
  return utf8(canonicalXml(xml));
}

/**
 * The signed document, from the unsigned one and its signature's parts: every byte of it. A server
 * that rebuilds what a till signed compares against this, so nothing can travel inside a signature
 * that the profile does not put there.
 */
export function assembleSignedEcf(xml: string, { digest, value, certificate }: EcfSignatureParts): string {
  const signature =
    `<Signature xmlns="${DSIG}">${signedInfoOf(digest, '<SignedInfo>')}<SignatureValue>${value}</SignatureValue>` +
    `<KeyInfo><X509Data><X509Certificate>${certificate}</X509Certificate></X509Data></KeyInfo></Signature>`;
  const end = xml.lastIndexOf('</');
  if (end < 0) throw new Error('The document to sign has no content');
  return withDgiiCharacterReferences(xml.slice(0, end) + signature + xml.slice(end));
}

/**
 * Signs a document {@link serializeXml} wrote, appending `<Signature>` as the last child of its root.
 */
export async function signEcfXml(xml: string, key: EcfSigningKey): Promise<string> {
  const digest = base64(await key.digest(ecfDigestInput(xml)));
  // Canonicalised alone, SignedInfo states the namespace it inherits from Signature, and its empty
  // elements are written as pairs of tags.
  const canonical = signedInfoOf(digest, `<SignedInfo xmlns="${DSIG}">`).replace(/<(\w+)( [^<>]*)\/>/g, '<$1$2></$1>');
  const value = base64(await key.sign(utf8(canonical)));
  return assembleSignedEcf(xml, { digest, value, certificate: key.certificate });
}

/**
 * Código de seguridad: the DGII defines it as the first 6 characters of the document's
 * SignatureValue. It is printed, and part of the QR. Null for a document without a signature.
 */
export function securityCodeOf(signedXml: string): string | null {
  const value = /<(?:[\w-]+:)?SignatureValue[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?SignatureValue>/.exec(signedXml)?.[1];
  return value === undefined ? null : value.replace(/\s+/g, '').substring(0, 6);
}
