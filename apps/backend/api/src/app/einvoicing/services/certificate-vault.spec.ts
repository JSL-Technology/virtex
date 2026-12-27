import * as crypto from 'crypto';
import { CertificateVaultService } from './certificate-vault.service';
import { SigningDataKeys } from './signing-data-keys';
import { signingKeyringFrom, SigningKeyringError } from './signing-keyring';
import { environmentWith, type Variables } from '../../config/testing/environment';

/**
 * The envelope a signing certificate is stored in, and the keyring that seals it.
 *
 * Pinned here:
 *
 *  1. **A salt per record.** `scrypt` was once given a constant, so every tenant's certificate in a
 *     deployment shared one derived key. The salt is random per record and travels in the envelope.
 *  2. **No legacy branch for the constant-salt shape** (`iv:tag:data`): it is refused with a message
 *     that says what to do.
 *  3. **The key that sealed it** (audit 2026-12-13, A-06): every envelope names its key, a retired
 *     key still opens what it sealed, a KMS key seals each record under its own data key, and a
 *     record cannot be relabelled as another key's.
 */
const CONFIGURED = 'una-clave-de-cifrado-suficientemente-larga';
const RETIRED = 'la-clave-anterior-tambien-bastante-larga';

/** A deployment: in development the key would never be missing. */
const deployment = (settings: Variables) => environmentWith({ NODE_ENV: 'production', ...settings });
const vaultWith = (settings: Variables, dataKeys?: SigningDataKeys) => new CertificateVaultService(deployment(settings), dataKeys);
const vault = () => vaultWith({ SIGNING_CERT_ENCRYPTION_KEY: CONFIGURED });

/** A stand-in for KMS: wraps data keys under its own master key, and counts what it is asked. */
const fakeKms = () => {
  const master = crypto.randomBytes(32);
  const calls = { generate: 0, unwrap: 0 };
  const dataKeys: SigningDataKeys = {
    async generate() {
      calls.generate++;
      const plaintext = crypto.randomBytes(32);
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', master, iv);
      const sealed = Buffer.concat([cipher.update(plaintext), cipher.final()]);
      return { plaintext: Buffer.from(plaintext), wrapped: Buffer.concat([iv, cipher.getAuthTag(), sealed]) };
    },
    async unwrap(_keyArn, wrapped) {
      calls.unwrap++;
      const decipher = crypto.createDecipheriv('aes-256-gcm', master, wrapped.subarray(0, 12));
      decipher.setAuthTag(wrapped.subarray(12, 28));
      return Buffer.concat([decipher.update(wrapped.subarray(28)), decipher.final()]);
    },
  };
  return { dataKeys, calls };
};

/** What the vault wrote before the keyring: `v2:salt:iv:tag:data`, scrypt of the one secret. */
const preKeyring = (secret: string, plaintext: string) => {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', crypto.scryptSync(secret, salt, 32), iv);
  const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return ['v2', salt, iv, cipher.getAuthTag(), data].map((part) => (typeof part === 'string' ? part : part.toString('base64'))).join(':');
};

describe('CertificateVaultService — the stored envelope', () => {
  it('round-trips what it sealed', async () => {
    const service = vault();
    const sealed = await service.encrypt(Buffer.from('material del certificado'));
    expect((await service.decrypt(sealed)).toString('utf8')).toBe('material del certificado');
  });

  it('seals the same plaintext differently every time, salt and IV both', async () => {
    const service = vault();
    const [first, second] = [await service.encrypt('igual'), await service.encrypt('igual')];
    expect(first).not.toBe(second);
    const saltOf = (payload: string) => payload.split(':')[2];
    const ivOf = (payload: string) => payload.split(':')[3];
    expect(saltOf(first)).not.toBe(saltOf(second));
    expect(ivOf(first)).not.toBe(ivOf(second));
  });

  it('names its version and the key that sealed it', async () => {
    const sealed = await vault().encrypt('x');
    expect(sealed.split(':')).toHaveLength(6);
    expect(sealed.startsWith('v3:local-1:')).toBe(true);
    expect(CertificateVaultService.keyIdOf(sealed)).toBe('local-1');
    const named = await vaultWith({ SIGNING_CERT_ENCRYPTION_KEY: CONFIGURED, SIGNING_CERT_ENCRYPTION_KEY_ID: 'k2027' }).encrypt('x');
    expect(CertificateVaultService.keyIdOf(named)).toBe('k2027');
  });

  it('refuses the retired constant-salt shape with a message that says what to do', async () => {
    await expect(vault().decrypt('aXY=:dGFn:ZGF0YQ==')).rejects.toMatchObject({
      messageKey: 'einvoicing.certificate.stored_in_a_retired_format',
    });
  });

  it('refuses anything else as a malformed envelope, not as a bad certificate', async () => {
    for (const payload of ['v2:only:three:parts', 'v1:a:b:c:d', 'v3:local-1:a:b:c']) {
      await expect(vault().decrypt(payload)).rejects.toMatchObject({
        messageKey: 'einvoicing.certificate_encrypted_data_format_invalid',
      });
    }
  });

  it('tampering with the ciphertext is a decrypt failure, not a wrong certificate', async () => {
    const service = vault();
    const parts = (await service.encrypt('material')).split(':');
    parts[5] = Buffer.from('otro material').toString('base64');
    await expect(service.decrypt(parts.join(':'))).rejects.toThrow();
  });

  it('will not operate at all without a configured key', async () => {
    await expect(vaultWith({}).encrypt('x')).rejects.toMatchObject({
      messageKey: 'einvoicing.signing_cert_encryption_key_not_configured',
    });
    // Too short is a configuration error the operator must fix, not a silent fallback.
    await expect(vaultWith({ SIGNING_CERT_ENCRYPTION_KEY: 'corta' }).encrypt('x')).rejects.toThrow(/SIGNING_CERT_ENCRYPTION_KEY.*at least 16/);
  });
});

describe('CertificateVaultService — the signing keyring (audit 2026-12-13, A-06)', () => {
  it('opens what a retired key sealed, and seals anything new with the active one', async () => {
    const before = vaultWith({ SIGNING_CERT_ENCRYPTION_KEY: RETIRED, SIGNING_CERT_ENCRYPTION_KEY_ID: 'k2026' });
    const sealed = await before.encrypt('certificado de 2026');

    const after = vaultWith({
      SIGNING_CERT_ENCRYPTION_KEY: CONFIGURED,
      SIGNING_CERT_ENCRYPTION_KEY_ID: 'k2027',
      SIGNING_CERT_RETIRED_KEYS: JSON.stringify({ k2026: RETIRED }),
    });
    expect((await after.decrypt(sealed)).toString('utf8')).toBe('certificado de 2026');
    expect(after.activeKeyId()).toBe('k2027');
    expect(CertificateVaultService.keyIdOf(await after.encrypt('nuevo'))).toBe('k2027');
  });

  it('says which key is missing when a record names one the ring no longer holds', async () => {
    const sealed = await vaultWith({ SIGNING_CERT_ENCRYPTION_KEY: RETIRED, SIGNING_CERT_ENCRYPTION_KEY_ID: 'k2026' }).encrypt('x');
    await expect(vaultWith({ SIGNING_CERT_ENCRYPTION_KEY: CONFIGURED, SIGNING_CERT_ENCRYPTION_KEY_ID: 'k2027' }).decrypt(sealed)).rejects.toMatchObject({
      messageKey: 'einvoicing.certificate.sealed_with_unknown_key',
      params: { keyId: 'k2026' },
    });
  });

  it('binds the key id to the ciphertext: a record relabelled as another key does not open', async () => {
    const service = vaultWith({
      SIGNING_CERT_ENCRYPTION_KEY: CONFIGURED,
      SIGNING_CERT_ENCRYPTION_KEY_ID: 'k2027',
      SIGNING_CERT_RETIRED_KEYS: JSON.stringify({ alias: CONFIGURED }),
    });
    const parts = (await service.encrypt('material')).split(':');
    parts[1] = 'alias'; // the same secret under another id: only the additional data tells them apart
    await expect(service.decrypt(parts.join(':'))).rejects.toThrow();
  });

  it('still opens what was sealed before the ring, under whichever local secret sealed it', async () => {
    const service = vaultWith({
      SIGNING_CERT_ENCRYPTION_KEY: CONFIGURED,
      SIGNING_CERT_RETIRED_KEYS: JSON.stringify({ k2026: RETIRED }),
    });
    expect((await service.decrypt(preKeyring(CONFIGURED, 'v2 activo'))).toString('utf8')).toBe('v2 activo');
    expect((await service.decrypt(preKeyring(RETIRED, 'v2 retirado'))).toString('utf8')).toBe('v2 retirado');
    expect(CertificateVaultService.keyIdOf(preKeyring(CONFIGURED, 'x'))).toBeNull();
    await expect(service.decrypt(preKeyring('una-clave-que-nadie-configuro', 'x'))).rejects.toMatchObject({
      messageKey: 'einvoicing.certificate.sealed_with_unknown_key',
    });
  });

  it('under a KMS key, seals each record with its own data key and asks KMS once per record', async () => {
    const { dataKeys, calls } = fakeKms();
    const service = vaultWith(
      { SIGNING_CERT_KMS_KEY: 'arn:aws:kms:us-east-1:111122223333:key/abc', SIGNING_CERT_ENCRYPTION_KEY: CONFIGURED },
      dataKeys,
    );
    const [first, second] = [await service.encrypt('uno'), await service.encrypt('dos')];
    expect(CertificateVaultService.keyIdOf(first)).toBe('kms-1');
    expect(first.split(':')[2]).not.toBe(second.split(':')[2]);
    expect(calls.generate).toBe(2);

    expect((await service.decrypt(first)).toString('utf8')).toBe('uno');
    expect((await service.decrypt(first)).toString('utf8')).toBe('uno');
    expect(calls.unwrap).toBe(1);

    // The local secret stays in the ring to open what it sealed before KMS was configured.
    const local = await vaultWith({ SIGNING_CERT_ENCRYPTION_KEY: CONFIGURED }).encrypt('antes de KMS');
    expect((await service.decrypt(local)).toString('utf8')).toBe('antes de KMS');
  });
});

describe('signingKeyringFrom', () => {
  const ring = (settings: Variables) => signingKeyringFrom(deployment(settings));

  it('is empty where no key is configured, and refuses retired keys without an active one', () => {
    expect(ring({})).toBeNull();
    expect(() => ring({ SIGNING_CERT_RETIRED_KEYS: JSON.stringify({ k1: RETIRED }) })).toThrow(SigningKeyringError);
  });

  it('makes the KMS key active when there is one, the local secret otherwise', () => {
    expect(ring({ SIGNING_CERT_ENCRYPTION_KEY: CONFIGURED })?.active).toMatchObject({ id: 'local-1', kind: 'local' });
    const both = ring({ SIGNING_CERT_ENCRYPTION_KEY: CONFIGURED, SIGNING_CERT_KMS_KEY: 'alias/firma', SIGNING_CERT_KMS_KEY_ID: 'kms-2027' });
    expect(both?.active).toMatchObject({ id: 'kms-2027', kind: 'kms', keyArn: 'alias/firma' });
    expect([...(both?.keys.keys() ?? [])]).toEqual(['local-1', 'kms-2027']);
  });

  it('reads retired keys, local and KMS, from a JSON object', () => {
    const keys = ring({
      SIGNING_CERT_ENCRYPTION_KEY: CONFIGURED,
      SIGNING_CERT_RETIRED_KEYS: JSON.stringify({ k2025: RETIRED, 'kms-2025': { kms: 'alias/firma-2025' } }),
    })?.keys;
    expect(keys?.get('k2025')).toMatchObject({ kind: 'local', secret: RETIRED });
    expect(keys?.get('kms-2025')).toMatchObject({ kind: 'kms', keyArn: 'alias/firma-2025' });
  });

  it('refuses a ring it could not use safely', () => {
    const key = { SIGNING_CERT_ENCRYPTION_KEY: CONFIGURED };
    // What a variable may be says its declaration; how the keys go together says the ring.
    expect(() => ring({ SIGNING_CERT_ENCRYPTION_KEY: 'corta' })).toThrow(/SIGNING_CERT_ENCRYPTION_KEY.*at least 16/);
    expect(() => ring({ ...key, SIGNING_CERT_ENCRYPTION_KEY_ID: 'con:dos puntos' })).toThrow(/SIGNING_CERT_ENCRYPTION_KEY_ID/);
    for (const retired of ['{no es json', '["k1"]', JSON.stringify({ k1: 42 })]) {
      expect(() => ring({ ...key, SIGNING_CERT_RETIRED_KEYS: retired })).toThrow(/SIGNING_CERT_RETIRED_KEYS.*JSON object/);
    }
    for (const retired of [{ 'local-1': RETIRED }, { k1: 'corta' }, { 'con:dos puntos': RETIRED }]) {
      expect(() => ring({ ...key, SIGNING_CERT_RETIRED_KEYS: JSON.stringify(retired) })).toThrow(SigningKeyringError);
    }
  });
});
