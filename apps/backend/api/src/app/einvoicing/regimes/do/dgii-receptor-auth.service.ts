import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, createHmac, hkdfSync, randomBytes, randomUUID, timingSafeEqual } from 'crypto';
import * as forge from 'node-forge';
import { SignJWT, jwtVerify } from 'jose';
import { AtomicCacheService } from '../../../cache/atomic-cache.service';
import { isDevLikeEnvironment } from '../../../config/environment';
import { BadRequestError, UnauthorizedError } from '../../../i18n/localized.exception';
import { loadTrustAnchors, verifyCertificateChain } from '../../services/certificate-trust';
import { EcfSignerService } from './ecf-signer.service';

const COUNTRY = 'DO';
const RNC = /^(\d{9}|\d{11})$/;

/** How long a seed may wait for its signature. The DGII fixes no figure; its own seeds live minutes. */
export const RECEPTOR_SEED_TTL_MS = 5 * 60_000;
/** How long a token is good for: the DGII's own tokens last one hour. */
export const RECEPTOR_TOKEN_TTL_SECONDS = 60 * 60;

const RANDOM_BYTES = 32;
const STAMP_BYTES = 8;
const MAC_BYTES = 32;
const SEED_BYTES = RANDOM_BYTES + STAMP_BYTES + MAC_BYTES;
const ISSUER = 'virtex:einvoicing:receptor';

/** What `validacioncertificado` answers: a token, when it was issued and when it stops working. */
export interface ReceptorToken {
  token: string;
  expedido: string;
  expira: string;
}

/**
 * The receptor's optional authentication service (audit 2026-12-10, C-04 follow-up).
 *
 * The DGII's *Descripción Técnica Emisores Electrónicos* lets every electronic receptor protect its
 * «Recepción» and «Aprobación comercial» services with a token, obtained the same way the DGII's
 * own services hand theirs out:
 *
 *   GET  /fe/autenticacion/api/semilla                → `SemillaModel` with `valor` and `fecha`
 *   POST /fe/autenticacion/api/validacioncertificado  → the seed, signed by the caller; answers with
 *                                                       `{ token, expira, expedido }` (RFC 6750)
 *
 * and, once the receptor has declared authentication, every call to the other two carries
 * `Authorization: Bearer <token>`. Declaring it is the tenant's choice (`inbound_authentication`).
 *
 * ## The seed holds its own proof
 *
 * A seed is 32 random bytes, the instant it was issued and an HMAC of both bound to the receptor's
 * RNC. Nothing is stored when one is handed out — a flood of `GET semilla` costs no memory — and a
 * seed the service did not issue, issued for another receptor or older than five minutes is refused
 * without a lookup. What does need memory is that a seed be used once: its first valid redemption
 * claims it atomically in the shared cache, so a captured signed seed cannot buy a second token on
 * this or any other replica.
 *
 * ## Who the caller is
 *
 * The signature must cover the whole document (the same check a received e-CF gets), and the
 * certificate it carries must chain to an authority the DGII accepts — the trust anchors the
 * deployment configured for DO, the same ones a tenant's own certificate is held to. A development
 * process without a trust store accepts any certificate still in force, as the upload does.
 *
 * ## The token
 *
 * A JWT (HS256) whose key is derived with HKDF from `JWT_SECRET` under its own label, so it can be
 * neither mistaken for nor forged from a session token; its audience is the receptor's RNC, so a
 * token obtained from one tenant opens nothing at another.
 */
@Injectable()
export class DgiiReceptorAuthService {
  private readonly logger = new Logger(DgiiReceptorAuthService.name);
  private readonly seedKey: Buffer;
  private readonly tokenKey: Uint8Array;
  private anchors: forge.pki.Certificate[] | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly signer: EcfSignerService,
    private readonly cache: AtomicCacheService,
  ) {
    const secret = config.getOrThrow<string>('JWT_SECRET');
    this.seedKey = Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), 'virtex:einvoicing:receptor-seed:v1', 32));
    this.tokenKey = new Uint8Array(hkdfSync('sha256', secret, Buffer.alloc(0), 'virtex:einvoicing:receptor-token:v1', 32));
  }

  /** `GET semilla`: a fresh seed for this receptor, as the XML the DGII's own service returns. */
  seed(rnc: string, now: number = Date.now()): string {
    this.assertRnc(rnc);
    const random = randomBytes(RANDOM_BYTES);
    const stamp = Buffer.alloc(STAMP_BYTES);
    stamp.writeBigUInt64BE(BigInt(now));
    const valor = Buffer.concat([random, stamp, this.mac(rnc, random, stamp)]).toString('base64');
    return (
      '<?xml version="1.0" encoding="utf-8"?>' +
      '<SemillaModel xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">' +
      `<valor>${valor}</valor><fecha>${new Date(now).toISOString()}</fecha>` +
      '</SemillaModel>'
    );
  }

  /** `POST validacioncertificado`: the signed seed for a token. */
  async exchange(rnc: string, signedSeed: string, now: number = Date.now()): Promise<ReceptorToken> {
    this.assertRnc(rnc);
    const valor = this.valueOf(signedSeed);
    const bytes = Buffer.from(valor, 'base64');
    if (bytes.length !== SEED_BYTES || bytes.toString('base64') !== valor) throw this.refused('seed_unknown');

    const random = bytes.subarray(0, RANDOM_BYTES);
    const stamp = bytes.subarray(RANDOM_BYTES, RANDOM_BYTES + STAMP_BYTES);
    const mac = bytes.subarray(RANDOM_BYTES + STAMP_BYTES);
    if (!timingSafeEqual(mac, this.mac(rnc, random, stamp))) throw this.refused('seed_unknown');
    const issuedAt = Number(stamp.readBigUInt64BE());
    // A seed from the future is as wrong as an old one: the stamp is ours, so either is tampering.
    if (issuedAt > now + 1_000 || now - issuedAt > RECEPTOR_SEED_TTL_MS) throw this.refused('seed_expired');

    if (!this.signer.verify(signedSeed)) throw this.refused('signature_invalid');
    const caller = this.callerOf(signedSeed, new Date(now));

    // Spent last, once everything else holds: a seed refused for a bad signature can still be
    // signed properly and presented again within its five minutes.
    const fingerprint = createHash('sha256').update(bytes).digest('hex');
    if (!(await this.cache.claimOnce(`einvoicing:receptor-seed:${fingerprint}`, RECEPTOR_SEED_TTL_MS + 60_000))) {
      throw this.refused('seed_used');
    }

    const issued = Math.floor(now / 1000);
    const expires = issued + RECEPTOR_TOKEN_TTL_SECONDS;
    const token = await new SignJWT({ cn: caller.commonName })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer(ISSUER)
      .setAudience(audienceOf(rnc))
      .setSubject(caller.fingerprint)
      .setJti(randomUUID())
      .setIssuedAt(issued)
      .setNotBefore(issued)
      .setExpirationTime(expires)
      .sign(this.tokenKey);
    this.logger.log(`Token de receptor emitido para ${rnc} a «${caller.commonName}» (${caller.fingerprint.slice(0, 16)}…).`);
    return { token, expedido: universalSortable(issued), expira: universalSortable(expires) };
  }

  /**
   * Whether `authorization` opens this receptor's services. Throws 401 when it does not; callers
   * ask only when the receptor declared authentication.
   */
  async assertAuthorized(rnc: string, authorization: string | undefined): Promise<void> {
    const match = /^Bearer\s+([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\s*$/i.exec(authorization ?? '');
    if (!match) throw new UnauthorizedError('einvoicing.do.receptor_token_required');
    try {
      await jwtVerify(match[1], this.tokenKey, {
        issuer: ISSUER,
        audience: audienceOf(rnc),
        algorithms: ['HS256'],
        requiredClaims: ['exp', 'sub', 'jti'],
        clockTolerance: 30,
      });
    } catch {
      throw new UnauthorizedError('einvoicing.do.receptor_token_invalid');
    }
  }

  // ── internals ────────────────────────────────────────────────────────────────

  private mac(rnc: string, random: Buffer, stamp: Buffer): Buffer {
    return createHmac('sha256', this.seedKey).update(`${rnc}|`).update(random).update(stamp).digest();
  }

  private assertRnc(rnc: string): void {
    if (!RNC.test(rnc)) throw new BadRequestError('einvoicing.do.receptor_not_found');
  }

  /** The one `valor` of a document whose root is `SemillaModel`. */
  private valueOf(xml: string): string {
    const body = xml.replace(/^\uFEFF/, '').replace(/<\?xml[^>]*\?>/, '').trimStart();
    if (!/^<(?:[\w-]+:)?SemillaModel\b/i.test(body)) throw new BadRequestError('einvoicing.do.receptor_seed_unreadable');
    const values = [...xml.matchAll(/<(?:[\w-]+:)?valor>([^<]*)<\/(?:[\w-]+:)?valor>/gi)];
    if (values.length !== 1) throw new BadRequestError('einvoicing.do.receptor_seed_unreadable');
    return values[0][1].replace(/\s+/g, '');
  }

  /** Who signed: the certificate the signature carries, held to the DGII's authorities. */
  private callerOf(xml: string, now: Date): { commonName: string; fingerprint: string } {
    const bodies = [...xml.matchAll(/<(?:[\w-]+:)?X509Certificate>([\s\S]*?)<\/(?:[\w-]+:)?X509Certificate>/g)].map((m) =>
      m[1].replace(/\s+/g, ''),
    );
    let chain: forge.pki.Certificate[];
    try {
      chain = bodies.map((body) => forge.pki.certificateFromAsn1(forge.asn1.fromDer(forge.util.decode64(body))));
    } catch {
      throw this.refused('signature_invalid');
    }
    const [leaf, ...intermediates] = chain;
    if (!leaf) throw this.refused('signature_invalid');

    const verdict = verifyCertificateChain(leaf, intermediates, this.trustAnchors(), now);
    if (!verdict.trusted) {
      const developmentWithoutStore = verdict.reason === 'no_trust_store' && isDevLikeEnvironment();
      const inForce = leaf.validity.notBefore.getTime() <= now.getTime() && now.getTime() <= leaf.validity.notAfter.getTime();
      if (!developmentWithoutStore || !inForce) throw this.refused('certificate_untrusted');
    }
    const der = Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(leaf)).getBytes(), 'binary');
    return {
      commonName: String(leaf.subject.getField('CN')?.value ?? '—'),
      fingerprint: createHash('sha256').update(der).digest('hex'),
    };
  }

  private trustAnchors(): forge.pki.Certificate[] {
    this.anchors ??= loadTrustAnchors(COUNTRY, (name) => this.config.get<string>(name));
    return this.anchors;
  }

  private refused(reason: keyof typeof REFUSALS): UnauthorizedError {
    return new UnauthorizedError(REFUSALS[reason]);
  }
}

/** Why a signed seed bought no token, as the key the caller reads. */
const REFUSALS = {
  seed_unknown: 'einvoicing.do.receptor_auth_seed_unknown',
  seed_expired: 'einvoicing.do.receptor_auth_seed_expired',
  seed_used: 'einvoicing.do.receptor_auth_seed_used',
  signature_invalid: 'einvoicing.do.receptor_auth_signature_invalid',
  certificate_untrusted: 'einvoicing.do.receptor_auth_certificate_untrusted',
} as const;

function audienceOf(rnc: string): string {
  return `receptor:${COUNTRY}:${rnc}`;
}

/** `yyyy-MM-ddTHH:mm:ssZ`, the .NET «universal sortable» pattern the DGII names. */
function universalSortable(epochSeconds: number): string {
  return new Date(epochSeconds * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}
