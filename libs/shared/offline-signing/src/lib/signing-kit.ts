import { DEVICE_KEY_ALGORITHM, WebCrypto, WebCryptoKey, fromBase64 } from './device-key';

/**
 * What the server hands a device it authorised, so it can issue signed documents for a while
 * without reaching the server.
 *
 * The company's signing key travels encrypted for that one device and for that one lease: AES-256-GCM
 * under a key made for this kit, itself wrapped with the device's public key. The device opens it
 * into a key it can sign with and cannot read (`openSigningKey`), keeps it in memory only, and drops
 * it when the lease ends. What is written to disk, a log or a backup is never the key.
 */
export interface OfflineSigningKit<Profile = unknown> {
  leaseId: string;
  deviceId: string;
  terminalId: string;
  issuedAt: string;
  /** After this the device signs nothing until it asks again (ISO 8601). */
  expiresAt: string;
  /** Which documents the device must know how to build: the regime's own name for its format. */
  format: string;
  /** The market's document types a till issues, by who buys: null where it has none. */
  documentTypes: OfflineDocumentTypes;
  /** What that format needs besides the sale: the issuer's data, the schemas. Read by its signer only. */
  profile: Profile;
  certificate: OfflineSigningCertificate;
  key: SealedSigningKey;
}

export interface OfflineDocumentTypes {
  consumer: string | null;
  taxpayer: string | null;
}

export interface OfflineSigningCertificate {
  /** The certificate in DER, base64: public, it goes inside each document's signature. */
  der: string;
  /** SHA-256 of the DER, hexadecimal. */
  thumbprint: string;
  notAfter: string;
}

/** The signing key, encrypted for one device. Every field is base64. */
export interface SealedSigningKey {
  /** The kit's AES key, wrapped with the device's public key (RSA-OAEP, SHA-256). */
  wrappedKey: string;
  iv: string;
  /** The PKCS#8 key under AES-256-GCM, its tag at the end, as WebCrypto reads it. */
  ciphertext: string;
}

/** What a sealed key is bound to: opened under any other of these, it does not authenticate. */
export interface SigningKeyBinding {
  leaseId: string;
  deviceId: string;
  terminalId: string;
  expiresAt: string;
  certificateThumbprint: string;
}

/**
 * The additional data the key is encrypted with. Both sides write it here, so a kit whose lease,
 * terminal or expiry was altered on the way opens nothing.
 */
export function signingKeyBinding(binding: SigningKeyBinding): Uint8Array<ArrayBuffer> {
  const claims = [
    'virtex-offline-signing-v1',
    binding.leaseId,
    binding.deviceId,
    binding.terminalId,
    binding.expiresAt,
    binding.certificateThumbprint,
  ];
  return new Uint8Array(new TextEncoder().encode(JSON.stringify(claims)));
}

/** The kit's own claims, as its key was bound to them. */
export function bindingOf(kit: OfflineSigningKit): SigningKeyBinding {
  return {
    leaseId: kit.leaseId,
    deviceId: kit.deviceId,
    terminalId: kit.terminalId,
    expiresAt: kit.expiresAt,
    certificateThumbprint: kit.certificate.thumbprint,
  };
}

/**
 * The signing key of a kit, ready to sign and impossible to read back: both unwrappings happen
 * inside WebCrypto, so the key is never a value this code holds. Rejects when the kit was sealed
 * for another device or altered.
 *
 * @param hash the digest the documents are signed with.
 */
export async function openSigningKey(
  crypto: WebCrypto,
  kit: OfflineSigningKit,
  devicePrivateKey: WebCryptoKey,
  hash: 'SHA-256' = 'SHA-256',
): Promise<WebCryptoKey> {
  const { subtle } = crypto;
  const wrapping = await subtle.unwrapKey(
    'raw',
    fromBase64(kit.key.wrappedKey),
    devicePrivateKey,
    { name: DEVICE_KEY_ALGORITHM.name },
    { name: 'AES-GCM', length: 256 },
    false,
    ['unwrapKey'],
  );
  return subtle.unwrapKey(
    'pkcs8',
    fromBase64(kit.key.ciphertext),
    wrapping,
    { name: 'AES-GCM', iv: fromBase64(kit.key.iv), additionalData: signingKeyBinding(bindingOf(kit)) },
    { name: 'RSASSA-PKCS1-v1_5', hash },
    false,
    ['sign'],
  );
}
