import type { Supplier } from '../suppliers/entities/supplier.entity';
import type { VendorBill } from './entities/vendor-bill.entity';

/**
 * The supplier as a purchase bill records them: who the document was with, copied from the
 * supplier whenever the draft is written (L-8c).
 *
 * One function for every path that writes it, so the supplier's number never travels without the
 * document it is and the state that issued it. Once the bill leaves its draft the database keeps
 * it (`TR_vendor_bills_supplier_frozen`): a return filed for the month says what the document
 * said, whatever the supplier's record says later.
 */
export type SupplierSnapshot = Pick<
  VendorBill,
  | 'supplierName'
  | 'supplierTaxId'
  | 'supplierTaxIdType'
  | 'supplierTaxIdCountry'
  | 'supplierCountry'
>;

/** What of a supplier its bill records. */
export type SnapshotSupplier = Pick<
  Supplier,
  | 'name'
  | 'taxId'
  | 'identityDocumentTypeCode'
  | 'identityDocumentCountry'
  | 'country'
>;

/** The columns a bill's supplier is read with, so no caller selects fewer than it copies. */
export const SUPPLIER_SNAPSHOT_COLUMNS = [
  'name',
  'taxId',
  'identityDocumentTypeCode',
  'identityDocumentCountry',
  'country',
] as const;

export function supplierSnapshotOf(
  supplier: SnapshotSupplier,
): SupplierSnapshot {
  // A supplier's number goes with the document it is, or neither is there
  // (`CK_suppliers_identity_document`, L-8a): they travel together, as stored.
  return {
    supplierName: supplier.name,
    supplierTaxId: supplier.taxId ?? null,
    supplierTaxIdType: supplier.identityDocumentTypeCode ?? null,
    supplierTaxIdCountry: supplier.identityDocumentCountry ?? null,
    // ISO 3166-1 alpha-2 on both sides (`CK_suppliers_country`, `CK_vendor_bills_supplier_country`).
    supplierCountry: supplier.country ?? null,
  };
}

/**
 * A supplier's record, in the shape the checks on a purchase's document read: what a bill being
 * written will freeze of it. A recorded bill is read with {@link billSupplier} instead.
 */
export function supplierParty(
  supplier: Pick<Supplier, 'id' | 'taxpayerType'> & SnapshotSupplier,
): BillSupplier {
  return billSupplier(
    { ...supplierSnapshotOf(supplier), vendorId: supplier.id },
    supplier,
  );
}

/** The supplier as a bill names them, in the shape the checks on a purchase's document read. */
export interface BillSupplier {
  /** The supplier record the bill is with (`vendor_id`), which a duplicate check keys on without a number. */
  id: string;
  name: string;
  taxId: string | null;
  documentType: string | null;
  documentCountry: string | null;
  country: string | null;
  /** The supplier's classification (`TaxpayerType`): the supplier's own, not the document's. */
  taxpayerType: string | null;
}

/**
 * Who a recorded bill is with: the snapshot it froze, never the supplier's record as it is now.
 * A check made when a draft is submitted judges the document the company will report, and that
 * names the supplier as the draft last recorded them. How the supplier is classified is the
 * record's (`classification`), passed by the caller that loaded it, so no check runs without it.
 */
export function billSupplier(
  bill: SupplierSnapshot & Pick<VendorBill, 'vendorId'>,
  classification: Pick<Supplier, 'taxpayerType'>,
): BillSupplier {
  return {
    id: bill.vendorId,
    name: bill.supplierName,
    taxId: bill.supplierTaxId,
    documentType: bill.supplierTaxIdType,
    documentCountry: bill.supplierTaxIdCountry,
    country: bill.supplierCountry,
    taxpayerType: classification.taxpayerType ?? null,
  };
}
