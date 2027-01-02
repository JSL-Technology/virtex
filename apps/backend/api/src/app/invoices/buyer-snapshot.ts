import type { Customer } from '../customers/entities/customer.entity';
import type { StatedDocument } from '../markets';
import type { Invoice } from './entities/invoice.entity';

/**
 * The buyer as a document records them: copied from the customer when the document is drafted,
 * and from the document a note modifies when a note is (QA-04).
 *
 * One function for every path that writes it, so the identifier never travels without the kind of
 * document it is. A note that copied the number and not its kind would send a passport as an RNC,
 * which is exactly what kept every export to a foreign buyer from being issued.
 */
export type BuyerSnapshot = Pick<
  Invoice,
  | 'customerName'
  | 'customerAddress'
  | 'customerAddressNumber'
  | 'customerAddressComplement'
  | 'customerAddressDistrict'
  | 'customerCity'
  | 'customerLocalityCode'
  | 'customerStateOrProvince'
  | 'customerPostalCode'
  | 'customerTaxId'
  | 'customerTaxIdType'
  | 'customerTaxIdCountry'
  | 'customerTaxpayerKind'
  | 'customerFiscalProfile'
  | 'customerCountry'
>;

/** The buyer's identifier as the document states it: the number with the document it is (L-8b). */
export function buyerDocumentOf(
  invoice: Pick<
    Invoice,
    'customerTaxId' | 'customerTaxIdType' | 'customerTaxIdCountry'
  >,
): StatedDocument {
  return {
    taxId: invoice.customerTaxId ?? null,
    type: invoice.customerTaxIdType ?? null,
    country: invoice.customerTaxIdCountry ?? null,
  };
}

export function buyerSnapshotOf(customer: Customer): BuyerSnapshot {
  // A customer's number goes with the document it is, or neither is there
  // (`CK_customers_identity_document`, L-8a), and with the kind of person it identifies
  // (`CK_customers_taxpayer_kind`, L-8b2): they travel together, as stored.
  return {
    customerName: customer.companyName,
    customerAddress: customer.address ?? null,
    customerAddressNumber: customer.addressNumber ?? null,
    customerAddressComplement: customer.addressComplement ?? null,
    customerAddressDistrict: customer.addressDistrict ?? null,
    customerCity: customer.city ?? null,
    customerLocalityCode: customer.localityCode ?? null,
    customerStateOrProvince: customer.stateOrProvince ?? null,
    customerPostalCode: customer.postalCode ?? null,
    customerTaxId: customer.taxId ?? null,
    customerTaxIdType: customer.identityDocumentTypeCode ?? null,
    customerTaxIdCountry: customer.identityDocumentCountry ?? null,
    customerTaxpayerKind: customer.taxpayerKind ?? null,
    // What the buyer answered of the market's buyer fields (L-8b3b), copied so a later edit of the
    // customer does not change what an issued document states.
    customerFiscalProfile: { ...(customer.fiscalProfile ?? {}) },
    customerCountry: customer.country ?? null,
  };
}

/** The buyer of the document a note modifies, as that document recorded them. */
export function buyerSnapshotFrom(document: BuyerSnapshot): BuyerSnapshot {
  return {
    customerName: document.customerName,
    customerAddress: document.customerAddress ?? null,
    customerAddressNumber: document.customerAddressNumber ?? null,
    customerAddressComplement: document.customerAddressComplement ?? null,
    customerAddressDistrict: document.customerAddressDistrict ?? null,
    customerCity: document.customerCity ?? null,
    customerLocalityCode: document.customerLocalityCode ?? null,
    customerStateOrProvince: document.customerStateOrProvince ?? null,
    customerPostalCode: document.customerPostalCode ?? null,
    customerTaxId: document.customerTaxId ?? null,
    customerTaxIdType: document.customerTaxIdType ?? null,
    customerTaxIdCountry: document.customerTaxIdCountry ?? null,
    customerTaxpayerKind: document.customerTaxpayerKind ?? null,
    customerFiscalProfile: { ...(document.customerFiscalProfile ?? {}) },
    customerCountry: document.customerCountry ?? null,
  };
}
