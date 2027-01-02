// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { MarketEInvoicing } from '../contracts';
import { needsCredentials } from '../kit/coverage';

/** Chile: whether the law requires electronic invoicing, and what the product does about it. */
export const einvoicing: MarketEInvoicing = {
  required: true,
  regime: 'SII DTE',
  // The SII publishes its own services (Maullín, Palena) and authenticates with the certificate of
  // the person who sends: a seed signed and exchanged for a token (F-48). Nothing to contract.
  channel: 'CERTIFICATE',
  // The city the DTE may state beside the comuna of origin (`CiudadOrigen`, optional). The giro and
  // the activity code are the company's fiscal profile, and the address and comuna of origin its
  // own address: stored once, where the company declares them, and not a second time here (L-8b3c).
  // The SII's resolution of the company, number and date, goes on every envío's carátula (F-48).
  settingsFields: ['originCity', 'issuerResolutionNumber', 'issuerResolutionDate'],
  rangeSecret: 'AUTHORISED_FOLIOS',
  signing: { regime: 'SII', representativeAllowed: true },
  coverage: needsCredentials(
      'SII — DTE 33/34/61',
      'tu certificado digital y tus folios CAF del SII',
    ),
};
