import { constants, createCipheriv, createPublicKey, createVerify, generateKeyPairSync, publicEncrypt, randomBytes, webcrypto } from 'node:crypto';
import { createDeviceKeyPair, deviceKeyFingerprint, devicePublicKey, deviceVerificationCode, fromBase64, toBase64, type WebCrypto, type WebCryptoKeyPair } from './device-key';
import { bindingOf, openSigningKey, signingKeyBinding, type OfflineSigningKit } from './signing-kit';

const crypto = webcrypto as unknown as WebCrypto;

/** Seals a key the way the server does, with Node's own primitives and none of this library's. */
function seal(publicKey: string, pkcs8: Buffer, kit: Omit<OfflineSigningKit, 'key'>): OfflineSigningKit {
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(signingKeyBinding(bindingOf(kit as OfflineSigningKit)));
  const ciphertext = Buffer.concat([cipher.update(pkcs8), cipher.final(), cipher.getAuthTag()]);
  const wrappedKey = publicEncrypt(
    {
      key: createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' }),
      padding: constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: 'sha256',
    },
    key,
  );
  return {
    ...kit,
    key: { wrappedKey: wrappedKey.toString('base64'), iv: iv.toString('base64'), ciphertext: ciphertext.toString('base64') },
  };
}

const claims: Omit<OfflineSigningKit, 'key'> = {
  leaseId: 'lease-1',
  deviceId: 'device-1',
  terminalId: 'CAJA-1',
  issuedAt: '2026-12-22T12:00:00.000Z',
  expiresAt: '2026-12-25T12:00:00.000Z',
  format: 'test',
  documentTypes: { consumer: 'C', taxpayer: null },
  profile: {},
  certificate: { der: '', thumbprint: 'ab'.repeat(32), notAfter: '2027-12-31T00:00:00.000Z' },
};

describe('offline signing kit', () => {
  const company = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pkcs8 = company.privateKey.export({ type: 'pkcs8', format: 'der' });
  let device: WebCryptoKeyPair;
  let kit: OfflineSigningKit;

  beforeAll(async () => {
    device = await createDeviceKeyPair(crypto);
    kit = seal(await devicePublicKey(crypto, device), pkcs8, claims);
  });

  it('opens on its own device into a key that signs and cannot be read', async () => {
    const key = await openSigningKey(crypto, kit, device.privateKey);
    const data = new TextEncoder().encode('un documento');
    const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, data);

    expect(createVerify('RSA-SHA256').update(data).verify(company.publicKey, Buffer.from(signature))).toBe(true);
    expect(key.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('pkcs8', key)).rejects.toThrow();
    await expect(crypto.subtle.exportKey('pkcs8', device.privateKey)).rejects.toThrow();
  });

  it('carries the key nowhere in the clear', () => {
    const travelled = JSON.stringify(kit);
    // Any 24 bytes of the key would show at one of the three base64 alignments.
    for (let at = 0; at + 24 <= pkcs8.length; at += 24) {
      expect(travelled).not.toContain(pkcs8.subarray(at, at + 24).toString('base64'));
    }
  });

  it('opens on no other device', async () => {
    const other = await createDeviceKeyPair(crypto);
    await expect(openSigningKey(crypto, kit, other.privateKey)).rejects.toThrow();
  });

  it.each([
    ['a longer lease', { expiresAt: '2027-12-25T12:00:00.000Z' }],
    ['another terminal', { terminalId: 'CAJA-2' }],
    ['another device', { deviceId: 'device-2' }],
    ['another lease', { leaseId: 'lease-2' }],
    ['another certificate', { certificate: { ...claims.certificate, thumbprint: 'cd'.repeat(32) } }],
  ])('does not open altered to %s', async (_what, change) => {
    await expect(openSigningKey(crypto, { ...kit, ...change }, device.privateKey)).rejects.toThrow();
  });

  it('names a device by a code two people can read out', async () => {
    const publicKey = await devicePublicKey(crypto, device);
    const fingerprint = await deviceKeyFingerprint(crypto, publicKey);

    expect(fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(deviceVerificationCode(fingerprint)).toMatch(/^([0-9A-F]{4}-){3}[0-9A-F]{4}$/);
    expect(deviceVerificationCode(fingerprint).replace(/-/g, '').toLowerCase()).toBe(fingerprint.slice(0, 16));
  });

  it('encodes any number of bytes both ways', () => {
    for (const size of [0, 1, 2, 3, 0x1fff, 0x2000, 0x2001, 100_000]) {
      const bytes = randomBytes(size);
      expect(toBase64(bytes)).toBe(bytes.toString('base64'));
      expect(Buffer.from(fromBase64(toBase64(bytes))).equals(bytes)).toBe(true);
    }
  });
});
