/**
 * The key pair of a device that may sign documents while it cannot reach the server.
 *
 * It signs nothing: it only opens what the server seals for this one device (`signing-kit.ts`). The
 * pair is made on the device and its private half never leaves it — the browser holds it
 * non-extractable — so whoever copies what travels, or the server's own records, copies nothing
 * that opens a kit.
 */

/** The platform's WebCrypto, by whichever types it comes with: the browser's or Node's. */
export type WebCrypto = typeof globalThis.crypto;
export type WebCryptoKey = Awaited<ReturnType<WebCrypto['subtle']['importKey']>>;
export interface WebCryptoKeyPair {
  publicKey: WebCryptoKey;
  privateKey: WebCryptoKey;
}

/** RSA-OAEP with SHA-256: what WebCrypto and Node both speak, with no curve to agree on. */
export const DEVICE_KEY_ALGORITHM = { name: 'RSA-OAEP', hash: 'SHA-256' } as const;
/** NIST SP 800-57 part 1: 3072 bits for keys used past 2030. */
export const DEVICE_KEY_MODULUS_BITS = 3072;

/** Make the device's pair: the private half can only unwrap, and cannot be read back. */
export async function createDeviceKeyPair(crypto: WebCrypto): Promise<WebCryptoKeyPair> {
  return crypto.subtle.generateKey(
    { ...DEVICE_KEY_ALGORITHM, modulusLength: DEVICE_KEY_MODULUS_BITS, publicExponent: new Uint8Array([1, 0, 1]) },
    false,
    ['wrapKey', 'unwrapKey'],
  );
}

/** The public half as it is sent to be authorised: SubjectPublicKeyInfo, DER, base64. */
export async function devicePublicKey(crypto: WebCrypto, pair: Pick<WebCryptoKeyPair, 'publicKey'>): Promise<string> {
  return toBase64(new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey)));
}

/** SHA-256 of the public key's DER, in hexadecimal: which key this is. */
export async function deviceKeyFingerprint(crypto: WebCrypto, publicKey: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', fromBase64(publicKey)));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * The fingerprint as two people compare it, one at the device and one approving it: its first 64
 * bits in groups of four. Each side works it out from the key it holds, so a key swapped on the
 * way shows two different codes.
 */
export function deviceVerificationCode(fingerprint: string): string {
  return (fingerprint.slice(0, 16).toUpperCase().match(/.{4}/g) ?? []).join('-');
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  // In chunks: spreading a whole key or document into one call overflows the argument list.
  for (let at = 0; at < bytes.length; at += 0x2000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x2000));
  return btoa(binary);
}

export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let at = 0; at < binary.length; at++) bytes[at] = binary.charCodeAt(at);
  return bytes;
}
