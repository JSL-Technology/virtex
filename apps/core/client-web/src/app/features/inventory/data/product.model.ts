export interface Product {
  id: string;
  name: string;
  sku?: string;
  description?: string;
  /**
   * The tenant's own category.
   *
   * Was a free-text string chosen from three options written into the product form's template.
   * `categoryId` is what is sent; `category` is the row the server joins back, so a register can
   * print the name without a second request.
   */
  categoryId?: string | null;
  category?: { id: string; name: string } | null;
  price: number;
  cost: number;
  stock: number;
  reorderLevel?: number;
  imageUrl?: string;
  status: 'Active' | 'Inactive';

  kind?: 'GOOD' | 'SERVICE';
  unitOfMeasure?: string;
  /** `TAXED`, `EXEMPT`, `ZERO_RATED`… as the fiscal regime names it. */
  taxTreatment?: string;
  /** A fraction, not a percentage: 0.18, never 18. */
  taxRate?: number;
  exciseRate?: number;
  /** A fixed tax of the catalogue charged per unit (FAC-TX-01). */
  exciseTaxId?: string | null;
  fiscalItemCode?: string | null;

  /** The code on the packaging (EAN/UPC/GTIN), unique among the tenant's products. */
  barcode?: string | null;
  brand?: string | null;
  /** Size, colour, weight… free descriptive pairs. */
  attributes?: Record<string, string> | null;
  /**
   * The codes the market requires of the item on a fiscal document, by the keys its country pack
   * declares (the Dominican ISC: Table I code, degrees of alcohol, reference quantities, PVP).
   */
  fiscalCodes?: Record<string, string> | null;

  organizationId: string;
  createdAt: Date;
  updatedAt: Date;
}
