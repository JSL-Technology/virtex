import { WebCrypto, createDeviceKeyPair, deviceKeyFingerprint, devicePublicKey } from '@virtex/shared/offline-signing';

/** The device's key, as the browser keeps it: the private half can be used and never read. */
export interface DeviceKey {
  privateKey: CryptoKey;
  publicKey: string;
  fingerprint: string;
}

/** A new one. Loaded when a supervisor asks for the device to be authorised, which most never do. */
export async function newDeviceKey(crypto: WebCrypto): Promise<DeviceKey> {
  const pair = await createDeviceKeyPair(crypto);
  const publicKey = await devicePublicKey(crypto, pair);
  return { privateKey: pair.privateKey as CryptoKey, publicKey, fingerprint: await deviceKeyFingerprint(crypto, publicKey) };
}
