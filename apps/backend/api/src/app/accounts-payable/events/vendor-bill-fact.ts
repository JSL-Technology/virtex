import type { VendorBillPostedEvent } from '../../contracts/business-events/purchasing.events';
import type { VendorBill } from '../entities/vendor-bill.entity';

/** What is announced of a supplier's bill, whatever happened to it. */
export function vendorBillFact(bill: VendorBill, actorUserId: string | null): Omit<VendorBillPostedEvent, 'journalEntryId'> {
  return {
    organizationId: bill.organizationId,
    actorUserId,
    billId: bill.id,
    billNumber: bill.supplierInvoiceNumber ?? bill.supplierFiscalNumber ?? null,
    supplierId: bill.vendor.id,
    supplierName: bill.vendor.name,
    total: Number(bill.total),
    currencyCode: bill.currencyCode,
  };
}
