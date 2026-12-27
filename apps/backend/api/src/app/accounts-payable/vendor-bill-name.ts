import { toIsoDate } from '../common/dates';
import type { VendorBill } from './entities/vendor-bill.entity';

/**
 * How a bill is named to a person.
 *
 * A bill carries no number of the product's own: the supplier's comprobante names it, else the
 * supplier's own document (a bill from abroad has no NCF), and one with neither is told apart by
 * its date and its total. It used to be named by its row's id, so the 609 asked to correct
 * «6f8b1c2a-1234-…» and the inbox listed «Factura de proveedor 6f8b1c2a» (QA-23).
 */
type Named = Pick<VendorBill, 'supplierFiscalNumber' | 'supplierInvoiceNumber'>;

/** The number the supplier gave it, if the bill carries one. */
export function vendorBillNumber(bill: Named): string | null {
  return bill.supplierFiscalNumber?.trim() || bill.supplierInvoiceNumber?.trim() || null;
}

export function vendorBillName(bill: Named & Pick<VendorBill, 'date' | 'currencyCode' | 'total'>): string {
  const number = vendorBillNumber(bill);
  if (number) return number;
  return [toIsoDate(bill.date), [bill.currencyCode, Number(bill.total ?? 0).toFixed(2)].filter(Boolean).join(' ')].join(' · ');
}
