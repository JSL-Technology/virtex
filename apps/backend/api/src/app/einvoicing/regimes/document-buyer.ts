import type { Invoice } from '../../invoices/entities/invoice.entity';
import type { PartyDocumentKey, TaxpayerKindValue } from '../../markets';

/**
 * The buyer as the document froze them: everything a regime's builder states about the buyer, and
 * only what the document recorded (L-8b2).
 *
 * The builders were handed the live `Customer`. An issued document re-sent after a contingency, or
 * built again to be re-signed, then named the buyer as the customer record said the day it was
 * sent — another number, another document, another address — and not as the document issued
 * says. The invoice freezes all of it (`buyerSnapshotOf`), so the builders read the invoice.
 */
export interface DocumentBuyer {
  name: string;
  /** The number and the document it is, together or not at all (`CK_invoices_customer_tax_id_document`). */
  identity: { taxId: string; document: PartyDocumentKey } | null;
  /** A juridical or a natural person; stated whenever there is a number (`CK_invoices_customer_taxpayer_kind`). */
  kind: TaxpayerKindValue | null;
  /** The street line, without the parts its country's model states apart (`xLgr`). */
  address: string | null;
  /** The number on the street, where the buyer's country states it apart (`nro`). */
  number: string | null;
  /** What the address adds to the number (`xCpl`). */
  complement: string | null;
  /** The neighbourhood (`xBairro`). */
  district: string | null;
  /** The locality's name: the catalogue's, where the buyer's country codes its localities. */
  city: string | null;
  /** The authority's code of the locality (`cMun`), where the buyer's country has a catalogue. */
  localityCode: string | null;
  stateOrProvince: string | null;
  postalCode: string | null;
  /** ISO 3166-1 alpha-2, or null. */
  country: string | null;
  /**
   * What the buyer answered of the issuer's market's buyer fields (`MarketIdentity.buyerFiscalFields`),
   * as the document froze it: AFIP's `CondicionIVAReceptorId`.
   */
  fiscalProfile: Readonly<Record<string, string>>;
}

type FrozenBuyer = Pick<
  Invoice,
  | 'customerName'
  | 'customerTaxId'
  | 'customerTaxIdType'
  | 'customerTaxIdCountry'
  | 'customerTaxpayerKind'
  | 'customerFiscalProfile'
  | 'customerAddress'
  | 'customerAddressNumber'
  | 'customerAddressComplement'
  | 'customerAddressDistrict'
  | 'customerCity'
  | 'customerLocalityCode'
  | 'customerStateOrProvince'
  | 'customerPostalCode'
  | 'customerCountry'
>;

/** The buyer a document names, from the document. */
export function documentBuyerOf(invoice: FrozenBuyer): DocumentBuyer {
  const taxId = invoice.customerTaxId?.trim() || null;
  const code = invoice.customerTaxIdType?.trim() || null;
  const country = invoice.customerTaxIdCountry?.trim().toUpperCase() || null;
  if (taxId && !(code && country)) {
    // The database refuses this row; a document assembled in memory that states it is a defect of
    // whoever assembled it, not a buyer to describe by the number's shape.
    throw new Error(
      'A document names its buyer by a number without the document it is',
    );
  }
  return {
    name: invoice.customerName,
    identity:
      taxId && code && country ? { taxId, document: { code, country } } : null,
    kind: invoice.customerTaxpayerKind ?? null,
    address: invoice.customerAddress?.trim() || null,
    number: invoice.customerAddressNumber?.trim() || null,
    complement: invoice.customerAddressComplement?.trim() || null,
    district: invoice.customerAddressDistrict?.trim() || null,
    city: invoice.customerCity?.trim() || null,
    localityCode: invoice.customerLocalityCode ?? null,
    stateOrProvince: invoice.customerStateOrProvince?.trim() || null,
    postalCode: invoice.customerPostalCode?.trim() || null,
    country: invoice.customerCountry ?? null,
    fiscalProfile: { ...(invoice.customerFiscalProfile ?? {}) },
  };
}
