import { Injectable, BadRequestException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import * as forge from 'node-forge';
import { SigningCertificate } from '../entities/signing-certificate.entity';
import { BadRequestError, InternalServerError } from '../../i18n/localized.exception';
import { isDevLikeEnvironment } from '../../config/environment';
import { CertificateFacts, inspectCertificate } from './certificate-inspector';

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
 * Encrypts signing certificates at rest and materializes their private key / X.509 in memory
 * only at signing time. Encryption is AES-256-GCM with a key derived (scrypt) from the configured
 * `SIGNING_CERT_ENCRYPTION_KEY`, so the database never stores the PKCS#12 bytes or its password in
 * the clear. This replaces the previous stub that hardcoded a fake `'---BEGIN PRIVATE KEY---...'`.
 *
 * ## The stored shape, and why it carries a version
 *
 * `v2:salt:iv:tag:data`, each part base64 — the same idiom as the payroll column transformer, which
 * puts a version in front of the ciphertext so the derivation can change without making every
 * stored value unreadable. The salt is RANDOM PER RECORD: scrypt's salt is what stops one derived
 * key covering the whole deployment, and the single constant this replaced gave exactly that.
 *
 * There is no legacy branch. The one-constant form (`iv:tag:data`) was derived from a salt that
 * carried the product's old, misspelled name, and a certificate stored under it is refused with a
 * message that says what to do: upload the PKCS#12 again. A compatibility path kept for ciphertext
 * nobody can decrypt without the old string would be a worse answer than an honest refusal — and
 * the string itself is exactly the kind of thing that must not survive a rename.
 */
@Injectable()
export class CertificateVaultService {
  private readonly logger = new Logger(CertificateVaultService.name);
  private static readonly VERSION = 'v2';
  private static readonly SALT_BYTES = 16;
  private static readonly IV_BYTES = 12;

  constructor(private readonly config: ConfigService) {}

  private secret(): string {
    const secret = this.config.get<string>('SIGNING_CERT_ENCRYPTION_KEY');
    if (!secret || secret.length < 16) {
      throw new InternalServerError('einvoicing.signing_cert_encryption_key_not_configured');
    }
    return secret;
  }

  private key(salt: Buffer | string): Buffer {
    return crypto.scryptSync(this.secret(), salt, 32);
  }

  /**
   * The key for a stored salt, derived once per process: each record has its own salt, so this
   * holds one 32-byte key per stored value read, bounded like the certificate cache. A key derived
   * from another secret is never reused — the secret is part of the cache key's digest.
   */
  private keyFor(salt: Buffer): Buffer {
    const secret = this.secret();
    const id = crypto.createHash('sha256').update(secret).update(salt).digest('base64');
    const known = this.derived.get(id);
    if (known) return known;
    const derived = this.key(salt);
    this.derived.set(id, derived);
    if (this.derived.size > CertificateVaultService.CACHE_MAX * 2) {
      const oldest = this.derived.keys().next().value;
      if (oldest !== undefined) this.derived.delete(oldest);
    }
    return derived;
  }

  private readonly derived = new Map<string, Buffer>();

  encrypt(plaintext: Buffer | string): string {
    const salt = crypto.randomBytes(CertificateVaultService.SALT_BYTES);
    const iv = crypto.randomBytes(CertificateVaultService.IV_BYTES);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key(salt), iv);
    const data = Buffer.concat([
      cipher.update(typeof plaintext === 'string' ? Buffer.from(plaintext, 'utf8') : plaintext),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();
    return [
      CertificateVaultService.VERSION,
      salt.toString('base64'),
      iv.toString('base64'),
      authTag.toString('base64'),
      data.toString('base64'),
    ].join(':');
  }

  decrypt(payload: string): Buffer {
    const parts = payload.split(':');
    if (parts.length === 3) {
      // The shape written before the envelope was versioned. Its key came from a global constant
      // that no longer exists, so this is a dead record, not a decryption failure.
      throw new BadRequestError('einvoicing.certificate.stored_in_a_retired_format');
    }
    const [version, saltB64, ivB64, tagB64, dataB64] = parts;
    if (parts.length !== 5 || version !== CertificateVaultService.VERSION || !saltB64 || !ivB64 || !tagB64 || !dataB64) {
      throw new InternalServerError('einvoicing.certificate_encrypted_data_format_invalid');
    }
    const salt = Buffer.from(saltB64, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', this.keyFor(salt), Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]);
  }

  /**
   * Parses a PKCS#12 (.p12/.pfx) with its password, validating it up front and returning the PEM
   * material plus certificate metadata. Throws a `BadRequestException` (not 500) on a bad password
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
  load(certificate: SigningCertificate): LoadedCertificate {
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
    const pfx = this.decrypt(certificate.encryptedPfx);
    const password = this.decrypt(certificate.encryptedPassword).toString('utf8');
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

  private cacheKey(certificate: SigningCertificate): string | null {
    if (!certificate.encryptedPfx || !certificate.encryptedPassword) return null;
    return crypto
      .createHash('sha256')
      .update(certificate.encryptedPfx)
      .update('\u0000')
      .update(certificate.encryptedPassword)
      .digest('hex');
  }
}
