import type { Customer } from '../customers/entities/customer.entity';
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
  'customerName' | 'customerAddress' | 'customerTaxId' | 'customerTaxIdType' | 'customerTaxIdCountry' | 'customerCountry'
>;

export function buyerSnapshotOf(customer: Customer): BuyerSnapshot {
  const taxId = customer.taxId?.trim() || null;
  // Both halves of the catalogue's key, and only with a number: the customer's own CHECK pairs them.
  const documented = !!taxId && !!customer.identityDocumentTypeCode && !!customer.identityDocumentCountry;
  return {
    customerName: customer.companyName,
    customerAddress: customer.address ?? null,
    customerTaxId: taxId,
    customerTaxIdType: documented ? (customer.identityDocumentTypeCode as string) : null,
    customerTaxIdCountry: documented ? (customer.identityDocumentCountry as string).toUpperCase() : null,
    customerCountry: isoCountry(customer.country),
  };
}

/** The buyer of the document a note modifies, as that document recorded them. */
export function buyerSnapshotFrom(document: BuyerSnapshot): BuyerSnapshot {
  return {
    customerName: document.customerName,
    customerAddress: document.customerAddress ?? null,
    customerTaxId: document.customerTaxId ?? null,
    customerTaxIdType: document.customerTaxIdType ?? null,
    customerTaxIdCountry: document.customerTaxIdCountry ?? null,
    customerCountry: document.customerCountry ?? null,
  };
}

/** A two-letter ISO 3166-1 code, or null: the customer's `country` is free text. */
export function isoCountry(value: string | null | undefined): string | null {
  const code = (value ?? '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : null;
}
