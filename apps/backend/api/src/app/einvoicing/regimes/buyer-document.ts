import { BadRequestError } from '../../i18n/localized.exception';
import { fiscalIdentifierFor, regimePartyDocument, type RegimePartyDocument } from '../../markets';
import type { DocumentBuyer } from './document-buyer';

/** The buyer's number with the code the regime gives the document it is. */
export interface RegimeBuyerDocument extends RegimePartyDocument {
  taxId: string;
}

/**
 * The buyer's document as `regime`, the e-invoicing of `market`, names it: the code the catalogue
 * declares for the document the invoice froze (`regimePartyDocument`).
 *
 * Null for a buyer the document names by no number: what an unidentified buyer is, and whether
 * the regime admits one, is each builder's to say. A document the regime gives no code is refused
 * by name. The builders used to fall back to the buyer's kind and then to their «unidentified»
 * code, so a passport went to the AFIP as `99` consumidor final with its digits as the number,
 * and a Dominican RNC to the DIAN as a Colombian NIT, its last digit split off as a check digit
 * (L-8b2).
 */
export function regimeBuyerDocument(regime: string, market: string, buyer: DocumentBuyer): RegimeBuyerDocument | null {
  if (!buyer.identity) return null;
  const { taxId, document } = buyer.identity;
  const named = regimePartyDocument(regime, market, document);
  if (!named) {
    throw new BadRequestError('einvoicing.buyer_document_not_declared_for_regime', {
      buyer: buyer.name,
      document: `${document.code} (${document.country})`,
      regime: regime.toUpperCase(),
    });
  }
  return { ...named, taxId };
}

/**
 * The buyer's document, for a regime that identifies a buyer by one document only — the SII by the
 * RUT, the SAT by the RFC: anything else is refused by name rather than written into the RUT's or
 * the RFC's place.
 */
export function requireBuyerDocument(
  regime: string,
  buyer: DocumentBuyer,
  accepted: { code: string; country: string },
): string | null {
  if (!buyer.identity) return null;
  const { taxId, document } = buyer.identity;
  if (document.code !== accepted.code || document.country !== accepted.country) {
    throw new BadRequestError('einvoicing.buyer_document_not_declared_for_regime', {
      buyer: buyer.name,
      document: `${document.code} (${document.country})`,
      regime: regime.toUpperCase(),
    });
  }
  return taxId;
}

/**
 * The issuer's document code under `regime`: the code of the market's fiscal identifier, which is
 * what an issuer registered with the authority holds. A market whose fiscal identifier declares no
 * code for its own regime is a defect of the catalogue, not of the document.
 */
export function issuerRegimeDocumentCode(regime: string, country: string): string {
  const code = fiscalIdentifierFor(country)?.regimeCodes?.[regime];
  if (!code) throw new Error(`The fiscal identifier of ${country} declares no code for the ${regime} regime`);
  return code;
}
