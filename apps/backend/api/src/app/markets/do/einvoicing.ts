// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { MarketEInvoicing } from '../contracts';
import { needsCredentials } from '../kit/coverage';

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
  // *Descripción Técnica Servicios DGII*: «se utilizará la versión 8 de código QR para la
  // representación impresa», for ConsultaTimbre and ConsultaTimbreFC alike (audit 2026-12-13, F-05).
  printedQrVersion: 8,
  coverage: needsCredentials(
      'DGII e-CF',
      'tu certificado digital de la DGII',
    ),
};
