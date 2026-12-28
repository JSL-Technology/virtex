import { Injectable } from '@nestjs/common';
import {
  DEVICE_KEY_MODULUS_BITS,
  OfflineDocumentTypes,
  OfflineSigningKit,
  SealedSigningKey,
  bindingOf,
  signingKeyBinding,
} from '@virtex/shared/offline-signing';
import * as crypto from 'crypto';
import { EntityManager } from 'typeorm';
import { BadRequestError, UnprocessableEntityError } from '../../i18n/localized.exception';
import { fiscalAuthorityOf } from '../../markets';
import { FiscalRegimeRegistry } from '../regimes/fiscal-regime.registry';
import { FiscalDocumentRefusedError, FiscalRegimeContext, SealedFiscalDocument } from '../regimes/fiscal-regime.types';
import type { OfflineIssuingDescription, TillSignedDocument } from '../regimes/offline-issuing.port';
import { SigningReadinessService } from './signing-readiness.service';

/** Who a kit is for. The public key is the one the company authorised, never one sent with the request. */
export interface OfflineSigningKitRequest {
  organizationId: string;
  countryCode: string;
  leaseId: string;
  deviceId: string;
  terminalId: string;
  devicePublicKey: string;
  issuedAt: Date;
  leaseHours: number;
  documentTypes: OfflineDocumentTypes;
}

/** A device's public key as it was checked and is kept. */
export interface DevicePublicKey {
  /** SubjectPublicKeyInfo, DER, base64. */
  publicKey: string;
  /** SHA-256 of that DER, hexadecimal. */
  fingerprint: string;
}

const MAX_DEVICE_KEY_BITS = 4096;

/**
 * Hands an authorised till what it needs to sign the company's documents without the server (R-05).
 *
 * The company's signing key leaves this process in one form only: encrypted for the one device that
 * was authorised, bound to its lease (`@virtex/shared/offline-signing`). This service is the only
 * place that touches it for that purpose — callers name a device and get back a sealed kit — and it
 * is never written, logged or returned in any other shape.
 */
@Injectable()
export class OfflineSigningKitService {
  constructor(
    private readonly regimes: FiscalRegimeRegistry,
    private readonly readiness: SigningReadinessService,
  ) {}

  /** Whether the market's authority takes documents a till signed without connectivity. */
  supports(countryCode: string | null | undefined): boolean {
    return Boolean(this.regimes.forCountry(countryCode)?.offlineIssuing);
  }

  /** The key a device wants authorised, checked: refused unless it is one a kit can be sealed for. */
  inspectDeviceKey(publicKey: string): DevicePublicKey {
    const refused = () => new BadRequestError('pos.offline_signing.device_key_invalid');
    let key: crypto.KeyObject;
    let der: Buffer;
    try {
      key = crypto.createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
      der = key.export({ type: 'spki', format: 'der' });
    } catch {
      throw refused();
    }
    const { modulusLength = 0, publicExponent } = key.asymmetricKeyDetails ?? {};
    if (key.asymmetricKeyType !== 'rsa' || modulusLength < DEVICE_KEY_MODULUS_BITS || modulusLength > MAX_DEVICE_KEY_BITS || publicExponent !== 65537n) {
      throw refused();
    }
    return { publicKey: der.toString('base64'), fingerprint: sha256(der) };
  }

  /**
   * What the regime says of the company, refused with the reason when its documents would not
   * stand: what the administrator reads when turning the feature on, and a till when it asks.
   */
  async describe(manager: EntityManager, organizationId: string, countryCode: string): Promise<OfflineIssuingDescription> {
    const port = this.regimes.forCountry(countryCode)?.offlineIssuing;
    if (!port) throw new BadRequestError('pos.offline_signing.not_in_market', { authority: fiscalAuthorityOf(countryCode) });
    await this.readiness.assertReadyToSign(organizationId, manager);
    try {
      return await port.describe({ organizationId, manager });
    } catch (error) {
      if (!(error instanceof FiscalDocumentRefusedError)) throw error;
      throw new UnprocessableEntityError('pos.offline_signing.company_data_refused', {
        authority: fiscalAuthorityOf(countryCode),
        issues: error.issues.map((issue) => ({ messageKey: issue.messageKey, params: { ...(issue.params ?? {}) } })),
        fields: error.issues.map((issue) => issue.field),
      });
    }
  }

  /**
   * A document a till signed with one of these kits, proved to be the one its sale makes; what the
   * outbox then sends, untouched (`OfflineIssuingPort.accept`).
   */
  async accept(
    manager: EntityManager,
    countryCode: string,
    document: TillSignedDocument,
  ): Promise<{ sealed: SealedFiscalDocument; fiscalAttributes: Record<string, string> }> {
    const port = this.regimes.forCountry(countryCode)?.offlineIssuing;
    if (!port) throw new BadRequestError('pos.offline_signing.not_in_market', { authority: fiscalAuthorityOf(countryCode) });
    return port.accept(manager, document);
  }

  /** The kit, and what to keep of it: which certificate signs and what the documents state of the company. */
  async issue(manager: EntityManager, request: OfflineSigningKitRequest): Promise<{ kit: OfflineSigningKit; issuer: Readonly<Record<string, unknown>> }> {
    const { organizationId, countryCode } = request;
    const { format, profile, issuer } = await this.describe(manager, organizationId, countryCode);
    const adapter = this.regimes.forCountry(countryCode);
    if (!adapter) throw new BadRequestError('pos.offline_signing.not_in_market', { authority: fiscalAuthorityOf(countryCode) });
    const certificate = await adapter.loadCertificate({ organizationId, manager } as FiscalRegimeContext);
    const x509 = new crypto.X509Certificate(certificate.certificatePem);
    const privateKey = crypto.createPrivateKey(certificate.privateKeyPem);
    // The documents are RSA-signed; and the key must be this certificate's, or nothing it signs verifies.
    if (privateKey.asymmetricKeyType !== 'rsa' || !x509.checkPrivateKey(privateKey)) {
      throw new BadRequestError('pos.offline_signing.certificate_not_usable');
    }
    const notAfter = new Date(x509.validTo);
    const leaseEnd = new Date(request.issuedAt.getTime() + request.leaseHours * 3_600_000);
    const unsealed: Omit<OfflineSigningKit, 'key'> = {
      leaseId: request.leaseId,
      deviceId: request.deviceId,
      terminalId: request.terminalId,
      issuedAt: request.issuedAt.toISOString(),
      // No lease outlives the certificate: past it, what the till signed would not be valid.
      expiresAt: (leaseEnd < notAfter ? leaseEnd : notAfter).toISOString(),
      format,
      documentTypes: request.documentTypes,
      profile,
      certificate: { der: x509.raw.toString('base64'), thumbprint: sha256(x509.raw), notAfter: notAfter.toISOString() },
    };
    return { kit: { ...unsealed, key: sealSigningKey(privateKey, request.devicePublicKey, unsealed) }, issuer };
  }
}

/** The signing key for one device's eyes: AES-256-GCM under a fresh key, wrapped with the device's. */
function sealSigningKey(privateKey: crypto.KeyObject, devicePublicKey: string, kit: Omit<OfflineSigningKit, 'key'>): SealedSigningKey {
  const wrapping = crypto.randomBytes(32);
  const pkcs8 = privateKey.export({ type: 'pkcs8', format: 'der' });
  try {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', wrapping, iv);
    cipher.setAAD(signingKeyBinding(bindingOf(kit as OfflineSigningKit)));
    const ciphertext = Buffer.concat([cipher.update(pkcs8), cipher.final(), cipher.getAuthTag()]);
    const wrappedKey = crypto.publicEncrypt(
      {
        key: crypto.createPublicKey({ key: Buffer.from(devicePublicKey, 'base64'), format: 'der', type: 'spki' }),
        padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: 'sha256',
      },
      wrapping,
    );
    return { wrappedKey: wrappedKey.toString('base64'), iv: iv.toString('base64'), ciphertext: ciphertext.toString('base64') };
  } finally {
    wrapping.fill(0);
    pkcs8.fill(0);
  }
}

function sha256(data: Buffer): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}
