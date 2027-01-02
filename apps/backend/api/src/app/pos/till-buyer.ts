import { BadRequestError } from '../i18n/localized.exception';
import type { PartyDocumentResolver } from '../localization/contracts/identity-document-catalogue.contract';
import type { StatedDocument } from '../markets';
import type { PosSale } from './entities/pos-sale.entity';

/** The buyer a till document names by their tax identifier: the number and the document it is. */
export type TillBuyerDocument = Pick<
  PosSale,
  'customerTaxId' | 'customerTaxIdType' | 'customerTaxIdCountry'
>;

/** The buyer's identifier as the till document states it: the number with the document it is. */
export function tillBuyerStated(buyer: TillBuyerDocument): StatedDocument {
  return {
    taxId: buyer.customerTaxId,
    type: buyer.customerTaxIdType,
    country: buyer.customerTaxIdCountry,
  };
}

/** A till document that names no buyer by a number: the anonymous consumer, or a name keyed in. */
export const NO_TILL_BUYER: TillBuyerDocument = {
  customerTaxId: null,
  customerTaxIdType: null,
  customerTaxIdCountry: null,
};

/**
 * Which document the identifier a buyer gave at the till is, by the catalogue (L-8b).
 *
 * A buyer gives it for their tax credit, so it is one of the market's own documents: the till's
 * taxpayer receipt names a domestic taxpayer, and the numbering then checks that the market's rule
 * recognises them. The document is resolved here, once, and stored beside the number, so neither
 * the e-CF nor the 607 has to read it from the number's shape. A value two documents accept is
 * refused until the cashier names one (`typeCode`); an empty one names no buyer.
 */
export async function tillBuyerDocument(
  resolver: PartyDocumentResolver,
  market: string,
  value: string | null | undefined,
  typeCode?: string | null,
): Promise<TillBuyerDocument> {
  const resolved = await resolver.resolveParty({
    value,
    typeCode,
    documentCountry: market,
    fallbackCountry: market,
    appliesTo: 'both',
    usedFor: 'invoicing',
  });
  if (resolved.ok) {
    return {
      customerTaxId: resolved.value,
      customerTaxIdType: resolved.typeCode,
      customerTaxIdCountry: resolved.countryCode,
    };
  }
  switch (resolved.reason) {
    case 'type_ambiguous':
      throw new BadRequestError('pos.buyer_document_ambiguous', {
        value: (value ?? '').trim(),
        documents: (resolved.documentLabels ?? []).join(' / '),
      });
    case 'type_required':
      throw new BadRequestError('pos.buyer_document_type_required', {
        country: resolved.country,
      });
    case 'type_not_issued':
      throw new BadRequestError('pos.buyer_document_not_issued', {
        code: resolved.code ?? '',
        country: resolved.country,
      });
    default:
      throw new BadRequestError('pos.buyer_document_invalid', {
        document: resolved.documentLabel ?? resolved.country,
      });
  }
}
