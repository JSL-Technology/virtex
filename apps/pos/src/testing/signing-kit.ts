import { constants, createCipheriv, createPublicKey, generateKeyPairSync, publicEncrypt, randomBytes, webcrypto } from 'node:crypto';
import { TextDecoder, TextEncoder } from 'node:util';
import { ECF_OFFLINE_FORMAT, type EcfOfflineProfile } from '@virtex/shared/ecf';
import { OfflineSigningKit, WebCrypto, bindingOf, signingKeyBinding } from '@virtex/shared/offline-signing';
import { ECF_LAYOUTS } from './ecf-layouts';

/** Gives the test's browser the WebCrypto every browser has and jsdom does not. */
export function useWebCrypto(): WebCrypto {
  Object.assign(globalThis, { TextEncoder, TextDecoder });
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
  return webcrypto as unknown as WebCrypto;
}

/** A company's signing key, made for the test: its public half checks what the till signed. */
export function companyKey() {
  return generateKeyPairSync('rsa', { modulusLength: 2048 });
}
export type CompanyKey = ReturnType<typeof companyKey>;

export const PROFILE: EcfOfflineProfile = {
  emisor: {
    rnc: '131246753',
    razonSocial: 'Comercial Brisa SRL',
    direccion: 'C/ Duarte 101',
  } as EcfOfflineProfile['emisor'],
  tipoIngresos: '01',
  timeZone: 'America/Santo_Domingo',
  stamp: {
    timbre: 'https://ecf.dgii.gov.do/certecf/ConsultaTimbre',
    timbreConsumo: 'https://fc.dgii.gov.do/certecf/ConsultaTimbreFC',
  },
  layouts: ECF_LAYOUTS,
  itbis: { general: 0.18, reduced: 0.16 },
};

/** A kit sealed as the server seals it, with Node's own primitives and none of the product's. */
export function sealedKit(company: CompanyKey, devicePublicKey: string, over: Partial<Omit<OfflineSigningKit, 'key'>> = {}): OfflineSigningKit {
  const now = Date.now();
  const claims: Omit<OfflineSigningKit, 'key'> = {
    leaseId: '7b1f7a52-6f1b-4c34-9a55-3d1f0a4f9c01',
    deviceId: '2c5f1f0e-8a77-4f0e-b0c6-0f8f3f5f7a02',
    terminalId: 'main',
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 72 * 3_600_000).toISOString(),
    format: ECF_OFFLINE_FORMAT,
    documentTypes: { consumer: 'E32', taxpayer: 'E31' },
    profile: PROFILE,
    certificate: { der: Buffer.from('test certificate').toString('base64'), thumbprint: 'ab'.repeat(32), notAfter: '2099-12-31T00:00:00.000Z' },
    ...over,
  };
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(signingKeyBinding(bindingOf(claims as OfflineSigningKit)));
  const pkcs8 = company.privateKey.export({ type: 'pkcs8', format: 'der' });
  const wrappedKey = publicEncrypt(
    {
      key: createPublicKey({ key: Buffer.from(devicePublicKey, 'base64'), format: 'der', type: 'spki' }),
      padding: constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: 'sha256',
    },
    key,
  );
  return {
    ...claims,
    key: {
      wrappedKey: wrappedKey.toString('base64'),
      iv: iv.toString('base64'),
      ciphertext: Buffer.concat([cipher.update(pkcs8), cipher.final(), cipher.getAuthTag()]).toString('base64'),
    },
  };
}
