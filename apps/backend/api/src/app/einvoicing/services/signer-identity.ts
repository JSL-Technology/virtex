import * as forge from 'node-forge';
import { CertificatePolicy } from '../contracts/certificate-policy';
import { assessCertificate, inspectCertificate } from './certificate-inspector';
import { verifyCertificateChain } from './certificate-trust';
import { marketTimeZone } from '../../shared/fiscal-clock';

/**
 * Who signed a document received from a counterparty, and whether that someone may sign it
 * (audit 2026-12-12, H-02).
 *
 * The receptor used to check that the enveloped signature matched the certificate the signature
 * itself carries — and nothing about the certificate. Any self-made key could sign an e-CF «from»
 * any RNC and the company acknowledged it as received; the forged supplier's document then sat in
 * the inbox as if it were real. A signature proves who signed only through the certificate:
 *
 * 1. the certificate chains to an authority the tax administration accepts, and was in force when
 *    the document says it was signed (and is not dated in the future);
 * 2. it belongs to the party the document names: the issuer's own identifier, or — where the market
 *    signs that way — a natural person (the representative authorised before the DGII). A
 *    certificate that names ANOTHER company is refused outright.
 *
 * The certificate rules are those applied when a company uploads its own (`assessCertificate`), so
 * the two ends of the exchange cannot drift apart.
 */
export type SignerVerdict =
  | { accepted: true; holderTaxId: string; holderKind: 'company' | 'person'; anchor: string | null }
  | { accepted: false; reason: 'no_certificate' | 'untrusted_chain' | 'no_trust_store' | 'not_the_signer'; detail?: string };

export interface SignerExpectations {
  country: string;
  /** The identifier the document says signed it (`RNCEmisor` of an e-CF, `RNCComprador` of an ACECF). */
  taxId: string;
  policy: CertificatePolicy;
  anchors: readonly forge.pki.Certificate[];
  /** When the document says it was signed; `now` when it does not say. */
  signedAt: Date;
  now: Date;
  /** A development process without a trust store accepts a certificate in force from anyone. */
  developmentWithoutStore: boolean;
  allowTestCertificates: boolean;
}

/** The certificates of `X509Certificate` elements, leaf first. */
export function certificatesOf(bodies: readonly string[]): forge.pki.Certificate[] | null {
  try {
    return bodies.map((text) =>
      forge.pki.certificateFromAsn1(forge.asn1.fromDer(forge.util.decode64(text.replace(/\s+/g, '')))),
    );
  } catch {
    return null;
  }
}

export function assessSigner(chain: readonly forge.pki.Certificate[] | null, expected: SignerExpectations): SignerVerdict {
  const [leaf, ...intermediates] = chain ?? [];
  if (!leaf) return { accepted: false, reason: 'no_certificate' };

  // A document cannot have been signed after it arrived: a future signing time is read as now.
  const at = expected.signedAt.getTime() > expected.now.getTime() ? expected.now : expected.signedAt;

  const trust = verifyCertificateChain(leaf, intermediates, expected.anchors, at);
  let anchor: string | null = null;
  if (trust.trusted) {
    anchor = trust.anchor;
  } else if (!(trust.reason === 'no_trust_store' && expected.developmentWithoutStore)) {
    return { accepted: false, reason: trust.reason };
  }

  // The signer is a counterparty, not a company of this product: its dates are its market's.
  const signerTimeZone = marketTimeZone(expected.country);
  try {
    const assessment = assessCertificate(
      inspectCertificate(leaf),
      { country: expected.country, taxId: expected.taxId, timeZone: signerTimeZone },
      expected.policy,
      // A self-signed certificate only passes in a development process that allowed it, and only
      // when there is no trust store to chain to; with one, the chain check above already refused it.
      { allowTestCertificates: expected.allowTestCertificates || expected.developmentWithoutStore, now: at },
    );
    return { accepted: true, holderTaxId: assessment.holderTaxId, holderKind: assessment.holderKind, anchor };
  } catch (error) {
    const key = (error as { response?: { key?: string }; key?: string })?.key ?? (error as Error)?.message;
    return { accepted: false, reason: 'not_the_signer', detail: typeof key === 'string' ? key : undefined };
  }
}

/** `FechaHoraFirma` (`dd-MM-yyyy HH:mm:ss`, the issuer's local time in the DO, UTC-4, no DST). */
export function dominicanSigningTime(value: string | null | undefined, fallback: Date): Date {
  const match = /^(\d{2})-(\d{2})-(\d{4})[ T](\d{2}):(\d{2}):(\d{2})$/.exec((value ?? '').trim());
  if (!match) return fallback;
  const [, dd, mm, yyyy, hh, mi, ss] = match;
  const at = new Date(`${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}-04:00`);
  return Number.isNaN(at.getTime()) ? fallback : at;
}
