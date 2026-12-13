import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import * as forge from 'node-forge';
import { SigningCertificate } from '../entities/signing-certificate.entity';
import { BadRequestError, InternalServerError } from '../../i18n/localized.exception';
import { isDevLikeEnvironment } from '../../config/environment';
import { CertificateFacts, inspectCertificate } from './certificate-inspector';
import { SigningKey, SigningKeyring, SigningKeyringError, signingKeyringFrom } from './signing-keyring';
import { SIGNING_DATA_KEYS, SigningDataKeys } from './signing-data-keys';

export interface LoadedCertificate {
  privateKeyPem: string;
  certificatePem: string;
  subjectCommonName?: string;
  serialNumber?: string;
  notBefore?: Date;
  notAfter?: Date;
}

/** A parsed certificate with who it was issued to and by whom (see `certificate-inspector`). */
export type InspectedCertificate = LoadedCertificate & {
  facts: CertificateFacts;
  /** The holder's certificate, and the other certificates the file carries (its chain). */
  leaf: forge.pki.Certificate;
  intermediates: forge.pki.Certificate[];
};

/**
 * Encrypts signing certificates (and the secrets of number ranges) at rest, and materializes their
 * private key / X.509 in memory only at signing time. AES-256-GCM, under the keys of the signing
 * keyring (`signing-keyring.ts`), so the database never stores the PKCS#12 bytes or its password in
 * the clear.
 *
 * ## The stored shape
 *
 * `v3:<keyId>:<keyMaterial>:<iv>:<tag>:<data>`, the binary parts base64:
 *
 * - `keyId` names the key of the ring that sealed it, so a key can be replaced without orphaning
 *   what it sealed (audit 2026-12-13, A-06), and the rotation knows what is left to re-seal.
 * - `keyMaterial` is what turns that key into this record's AES key: a random salt for scrypt under
 *   a local secret, or the record's own data key wrapped by KMS under a `kms` key.
 * - `v3:<keyId>` is the GCM additional data: a record cannot be relabelled as another key's.
 *
 * `v2:<salt>:<iv>:<tag>:<data>` is what the vault wrote before the ring: no key id, a random salt per
 * record, sealed with the one secret there was. It is still read — by trying the ring's local
 * secrets, which GCM tells apart by authentication — until the rotation has re-sealed it as `v3`.
 *
 * There is no branch for the shape before that (`iv:tag:data`): it was derived from a salt that
 * carried the product's old, misspelled name, and a certificate stored under it is refused with a
 * message that says what to do — upload the PKCS#12 again.
 */
@Injectable()
export class CertificateVaultService implements OnModuleInit {
  private readonly logger = new Logger(CertificateVaultService.name);
  private static readonly VERSION = 'v3';
  private static readonly PRE_KEYRING_VERSION = 'v2';
  private static readonly SALT_BYTES = 16;
  private static readonly IV_BYTES = 12;

  constructor(
    private readonly config: ConfigService,
    @Optional() @Inject(SIGNING_DATA_KEYS) private readonly dataKeys?: SigningDataKeys,
  ) {}

  /** A keyring the configuration got wrong stops the boot, not the first signature hours later. */
  onModuleInit(): void {
    const ring = this.keyring();
    if (ring) {
      this.logger.log(
        `Llavero de firma: activa «${ring.active.id}» (${ring.active.kind}), ${ring.keys.size - 1} solo para abrir.`,
      );
    }
  }

  private ring: SigningKeyring | null | undefined;

  /** The ring, read from configuration once. Null: no key at all. */
  private keyring(): SigningKeyring | null {
    if (this.ring !== undefined) return this.ring;
    try {
      this.ring = signingKeyringFrom((name) => this.config.get<string>(name));
    } catch (error) {
      if (error instanceof SigningKeyringError) {
        this.logger.error(error.message);
        throw new InternalServerError('einvoicing.signing_keyring_invalid');
      }
      throw error;
    }
    return this.ring;
  }

  private requireKeyring(): SigningKeyring {
    const ring = this.keyring();
    if (!ring) throw new InternalServerError('einvoicing.signing_cert_encryption_key_not_configured');
    return ring;
  }

  /** Whether any key is configured: without one the vault seals nothing, and nothing needs rotating. */
  hasKeyring(): boolean {
    return this.keyring() !== null;
  }

  /** The id new material is sealed with: what the rotation compares stored records against. */
  activeKeyId(): string {
    return this.requireKeyring().active.id;
  }

  /** The key id a stored envelope names; null for one sealed before the ring (`v2`). */
  static keyIdOf(payload: string): string | null {
    const [version, keyId] = payload.split(':');
    return version === CertificateVaultService.VERSION && keyId ? keyId : null;
  }

  /**
   * The AES key a local secret gives for a salt, derived once per process: each record has its own
   * salt, so this holds one 32-byte key per stored value read, bounded like the certificate cache.
   * The secret is part of the cache key's digest: a key derived from another secret is never reused.
   */
  private localKey(secret: string, salt: Buffer): Buffer {
    const id = crypto.createHash('sha256').update(secret).update('\u0000').update(salt).digest('base64');
    return this.remember(id, () => crypto.scryptSync(secret, salt, 32));
  }

  /** A KMS-wrapped data key, unwrapped once per process: KMS is asked once per record, not per read. */
  private async kmsKey(keyArn: string, wrapped: Buffer): Promise<Buffer> {
    const id = crypto.createHash('sha256').update(keyArn).update('\u0000').update(wrapped).digest('base64');
    const known = this.derived.get(id);
    if (known) return known;
    const plaintext = await this.kms().unwrap(keyArn, wrapped);
    return this.remember(id, () => plaintext);
  }

  private remember(id: string, derive: () => Buffer): Buffer {
    const known = this.derived.get(id);
    if (known) return known;
    const derived = derive();
    this.derived.set(id, derived);
    if (this.derived.size > CertificateVaultService.CACHE_MAX * 2) {
      const oldest = this.derived.keys().next().value;
      if (oldest !== undefined) this.derived.delete(oldest);
    }
    return derived;
  }

  private readonly derived = new Map<string, Buffer>();

  private kms(): SigningDataKeys {
    if (!this.dataKeys) throw new InternalServerError('einvoicing.signing_keyring_invalid');
    return this.dataKeys;
  }

  /** Seals with the active key of the ring. */
  async encrypt(plaintext: Buffer | string): Promise<string> {
    const key = this.requireKeyring().active;
    let aesKey: Buffer;
    let keyMaterial: Buffer;
    if (key.kind === 'local') {
      keyMaterial = crypto.randomBytes(CertificateVaultService.SALT_BYTES);
      aesKey = crypto.scryptSync(key.secret, keyMaterial, 32);
    } else {
      const dataKey = await this.kms().generate(key.keyArn);
      keyMaterial = dataKey.wrapped;
      aesKey = dataKey.plaintext;
    }
    const iv = crypto.randomBytes(CertificateVaultService.IV_BYTES);
    const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv);
    cipher.setAAD(CertificateVaultService.additionalData(key.id));
    const data = Buffer.concat([
      cipher.update(typeof plaintext === 'string' ? Buffer.from(plaintext, 'utf8') : plaintext),
      cipher.final(),
    ]);
    if (key.kind === 'kms') aesKey.fill(0);
    return [
      CertificateVaultService.VERSION,
      key.id,
      keyMaterial.toString('base64'),
      iv.toString('base64'),
      cipher.getAuthTag().toString('base64'),
      data.toString('base64'),
    ].join(':');
  }

  async decrypt(payload: string): Promise<Buffer> {
    const parts = payload.split(':');
    if (parts.length === 3) {
      // The shape written before the envelope was versioned. Its key came from a global constant
      // that no longer exists, so this is a dead record, not a decryption failure.
      throw new BadRequestError('einvoicing.certificate.stored_in_a_retired_format');
    }
    const ring = this.requireKeyring();
    if (parts[0] === CertificateVaultService.PRE_KEYRING_VERSION && parts.length === 5 && parts.slice(1).every(Boolean)) {
      return this.openPreKeyring(ring, parts);
    }
    const [version, keyId, materialB64, ivB64, tagB64, dataB64] = parts;
    if (parts.length !== 6 || version !== CertificateVaultService.VERSION || !keyId || !materialB64 || !ivB64 || !tagB64 || !dataB64) {
      throw new InternalServerError('einvoicing.certificate_encrypted_data_format_invalid');
    }
    const key = ring.keys.get(keyId);
    if (!key) throw new InternalServerError('einvoicing.certificate.sealed_with_unknown_key', { keyId });
    const material = Buffer.from(materialB64, 'base64');
    const aesKey = key.kind === 'local' ? this.localKey(key.secret, material) : await this.kmsKey(key.keyArn, material);
    const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, Buffer.from(ivB64, 'base64'));
    decipher.setAAD(CertificateVaultService.additionalData(keyId));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]);
  }

  /** A `v2` envelope: whichever local secret of the ring sealed it, told apart by GCM's tag. */
  private openPreKeyring(ring: SigningKeyring, parts: string[]): Buffer {
    const [, saltB64, ivB64, tagB64, dataB64] = parts;
    const salt = Buffer.from(saltB64, 'base64');
    const locals = [ring.active, ...ring.keys.values()].filter(
      (key, index, all): key is Extract<SigningKey, { kind: 'local' }> =>
        key.kind === 'local' && all.findIndex((other) => other.id === key.id) === index,
    );
    for (const key of locals) {
      try {
        const decipher = crypto.createDecipheriv('aes-256-gcm', this.localKey(key.secret, salt), Buffer.from(ivB64, 'base64'));
        decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
        return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]);
      } catch {
        // Not this secret: GCM refuses to authenticate under any other.
      }
    }
    throw new InternalServerError('einvoicing.certificate.sealed_with_unknown_key', { keyId: CertificateVaultService.PRE_KEYRING_VERSION });
  }

  private static additionalData(keyId: string): Buffer {
    return Buffer.from(`${CertificateVaultService.VERSION}:${keyId}`, 'utf8');
  }

  /**
   * Parses a PKCS#12 (.p12/.pfx) with its password, validating it up front and returning the PEM
   * material plus certificate metadata. Throws a `BadRequestError` (not 500) on a bad password
   * or malformed file, because that is user-correctable input.
   */
  parsePkcs12(pfx: Buffer, password: string): InspectedCertificate {
    let p12: forge.pkcs12.Pkcs12Pfx;
    try {
      const asn1 = forge.asn1.fromDer(forge.util.createBuffer(pfx.toString('binary')));
      p12 = forge.pkcs12.pkcs12FromAsn1(asn1, password);
    } catch {
      throw new BadRequestError('einvoicing.certificate_could_not_opened_invalid_file');
    }

    const keyBags = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag });
    const keyBag = keyBags[forge.pki.oids.pkcs8ShroudedKeyBag]?.[0];
    const certs = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? [])
      .map((bag) => bag.cert)
      .filter((cert): cert is forge.pki.Certificate => Boolean(cert));
    if (!keyBag?.key || certs.length === 0) {
      throw new BadRequestError('einvoicing.certificate_does_not_contain_valid_private');
    }

    // The holder's certificate is the one whose public key matches the private key — not the first
    // in the file: a file that lists its CA first was read as the CA's certificate.
    const privateKey = keyBag.key as forge.pki.rsa.PrivateKey;
    const cert =
      certs.find((candidate) => {
        const publicKey = candidate.publicKey as forge.pki.rsa.PublicKey;
        return Boolean(publicKey?.n && privateKey?.n && publicKey.n.equals(privateKey.n));
      }) ?? certs[0];
    const cnField = cert.subject.getField('CN');
    return {
      privateKeyPem: forge.pki.privateKeyToPem(keyBag.key),
      certificatePem: forge.pki.certificateToPem(cert),
      subjectCommonName: cnField?.value,
      serialNumber: cert.serialNumber,
      notBefore: cert.validity?.notBefore,
      notAfter: cert.validity?.notAfter,
      facts: inspectCertificate(cert),
      leaf: cert,
      intermediates: certs.filter((candidate) => candidate !== cert),
    };
  }

  /**
   * Whether a self-signed certificate may be used: only in a development or test process that
   * opted in with `SIGNING_ALLOW_TEST_CERTIFICATES=true`. Configuration validation already refuses the
   * flag anywhere else; this checks the environment again so a forgotten flag can never be enough.
   */
  testCertificatesAllowed(): boolean {
    return isDevLikeEnvironment() && String(this.config.get('SIGNING_ALLOW_TEST_CERTIFICATES')) === 'true';
  }

  /**
   * Decrypts a stored certificate and returns its usable PEM material for signing.
   *
   * Two scrypt derivations and a PKCS#12 parse cost about 85 ms of synchronous CPU, and the public
   * receptor endpoints used to pay it on every request, before reading the body (audit 2026-12-12,
   * H-03): a few dozen requests a second held the event loop of every tenant. The material is now
   * kept in memory, keyed by a digest of the CIPHERTEXT — a certificate replaced or re-encrypted is
   * a different key, so no invalidation can be forgotten — for `SIGNING_CERT_CACHE_TTL_SECONDS`
   * (default 900; 0 turns the cache off). The private key already lives in this process while it
   * signs; the cache lengthens that, never widens who can read it.
   */
  async load(certificate: Pick<SigningCertificate, 'encryptedPfx' | 'encryptedPassword'>): Promise<LoadedCertificate> {
    const ttlMs = this.cacheTtlMs();
    const key = ttlMs > 0 ? this.cacheKey(certificate) : null;
    if (key) {
      const hit = this.cache.get(key);
      if (hit && hit.expiresAt > Date.now()) {
        // Re-insert: the Map's order is the eviction order, least recently used first.
        this.cache.delete(key);
        this.cache.set(key, hit);
        return hit.value;
      }
      if (hit) this.cache.delete(key);
    }
    const pfx = await this.decrypt(certificate.encryptedPfx);
    const password = (await this.decrypt(certificate.encryptedPassword)).toString('utf8');
    const value = this.parsePkcs12(pfx, password);
    if (key) {
      this.cache.set(key, { value, expiresAt: Date.now() + ttlMs });
      while (this.cache.size > CertificateVaultService.CACHE_MAX) {
        const oldest = this.cache.keys().next().value;
        if (oldest === undefined) break;
        this.cache.delete(oldest);
      }
    }
    return value;
  }

  /** Forget every decrypted certificate (a certificate deactivated, a key rotated, a test). */
  clearCache(): void {
    this.cache.clear();
  }

  private static readonly CACHE_MAX = 512;
  private readonly cache = new Map<string, { value: LoadedCertificate; expiresAt: number }>();

  private cacheTtlMs(): number {
    const raw = this.config.get<string | number>('SIGNING_CERT_CACHE_TTL_SECONDS');
    const seconds = raw === undefined || raw === null || raw === '' ? 900 : Number(raw);
    return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0;
  }

  private cacheKey(certificate: Pick<SigningCertificate, 'encryptedPfx' | 'encryptedPassword'>): string | null {
    if (!certificate.encryptedPfx || !certificate.encryptedPassword) return null;
    return crypto
      .createHash('sha256')
      .update(certificate.encryptedPfx)
      .update('\u0000')
      .update(certificate.encryptedPassword)
      .digest('hex');
  }
}
