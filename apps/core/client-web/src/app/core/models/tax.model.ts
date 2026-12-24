import type { LocalizedName } from '@virtex/shared/types';
export enum TaxType {
  PERCENTAGE = 'Porcentaje',
  FIXED = 'Fijo',
}

export interface Tax {
  id: string;
  name: string;
  /** The name in the languages other than the books' — `name` is the record, in the books language. */
  nameTranslations?: LocalizedName;
  rate: number;
  type: TaxType;
  countryCode?: string;
  /** The period the rate may be applied in (LOC-06); null bounds are open. */
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  /** Set where the law fixes the rate: the platform keeps it, and only its name is the company's. */
  statutoryCode?: string | null;
  organizationId: string;
  createdAt: Date;
  updatedAt: Date;
}
/**
 * The catalogue key for a tax type. The stored values are Spanish words (`'Porcentaje'`, `'Fijo'`)
 * and were shown as such in every language (QA M-17).
 */
export function taxTypeLabel(type: TaxType | string | null | undefined): string {
  switch (type) {
    case TaxType.PERCENTAGE:
      return 'masters.taxes.type_percentage';
    case TaxType.FIXED:
      return 'masters.taxes.type_fixed';
    default:
      return type ?? '';
  }
}
