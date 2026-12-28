import type { Supplier } from '../entities/supplier.entity';

/**
 * Whether a supplier sells from another country, and so does not charge the consumption tax of the
 * company's: one classified as foreign, or established elsewhere.
 */
export function isSupplierAbroad(supplier: Pick<Supplier, 'taxpayerType' | 'country'> | null | undefined, companyCountry: string | null | undefined): boolean {
  const established = supplier?.country?.trim().toUpperCase();
  return supplier?.taxpayerType === 'FOREIGN' || Boolean(established && companyCountry && established !== companyCountry.toUpperCase());
}
