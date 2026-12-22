// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { MarketEInvoicing } from '../contracts';
import { needsCredentials } from '../kit/coverage';
import { AUTHORITY_MESSAGES } from './einvoicing/authority-messages';

/** Dominican Republic: whether the law requires electronic invoicing, and what the product does about it. */
export const einvoicing: MarketEInvoicing = {
  required: true,
  regime: 'DGII e-CF',
  channel: 'CERTIFICATE',
  settingsFields: [],
  rangeSecret: null,
  signing: { regime: 'DGII', representativeAllowed: true },
  // TesteCF (pre-certificación), CerteCF (certificación) and production: the DGII's three
  // environments (*Descripción Técnica Servicios DGII*, «Descripción de Ambientes»; *Proceso de
  // Certificación para ser Emisor Electrónico*: tests in pre-certification before applying).
  environments: ['TEST', 'CERTIFICATION', 'PRODUCTION'],
  // No receptor directory is published for CerteCF (`dgii-endpoints.ts`: its URL is null there), so
  // the delivery of an e-CF to its buyer — step 3 of the emisor-receptor model — cannot be exercised
  // in certification (audit 2026-12-13, A-04). Whether the DGII's certification tests that step, and
  // at which URL, is to be confirmed with the DGII: the audit could not verify it.
  environmentLimitations: { CERTIFICATION: ['einvoicing.do.certification_no_directory'] },
  // *Descripción Técnica Servicios DGII*: «se utilizará la versión 8 de código QR para la
  // representación impresa», for ConsultaTimbre and ConsultaTimbreFC alike (audit 2026-12-13, F-05).
  printedQrVersion: 8,
  // The DGII answers in Spanish: what it is known to say, for a company that reads another language.
  authorityMessages: AUTHORITY_MESSAGES,
  coverage: needsCredentials(
      'DGII e-CF',
      'tu certificado digital de la DGII',
    ),
};
