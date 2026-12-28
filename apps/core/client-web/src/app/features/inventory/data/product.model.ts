import type { ProductKindValue, ProductStatusValue, TrackingMethodValue } from '@virtex/shared/types';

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
  status: ProductStatusValue;

  kind?: ProductKindValue;
  /** The unit stock is counted in. Fixed once anything was counted in it (INV-14). */
  unitOfMeasure?: string;
  /** The unit purchase lines take unless they say otherwise; `null`: the stock unit. */
  purchaseUnitOfMeasure?: string | null;
  /** The unit sales lines take unless they say otherwise; `null`: the stock unit. */
  salesUnitOfMeasure?: string | null;
  /** Its packagings: one `unitOfMeasure` holds `factor` stock units — «CJ» = 24 (INV-14). */
  unitConversions?: ProductUnitConversion[];
  /**
   * How the warehouse follows it (V4): not at all, by lot (the batch printed on the goods), or one
   * serial number per unit (an IMEI). Changes only while nothing is in stock.
   */
  trackingMethod?: TrackingMethodValue;
  /** Each lot carries the last day it may be sold, and an expired lot is not sold. Needs lots. */
  tracksExpiry?: boolean;
  /** On creation only, with an opening stock of a tracked product: which lots that stock is. */
  openingLots?: Array<{ code: string; quantity: number; expiryDate?: string | null; manufacturedOn?: string | null }>;
  /** `TAXED`, `EXEMPT`, `ZERO_RATED`… as the fiscal regime names it. */
  taxTreatment?: string;
  /** A fraction, not a percentage: 0.18, never 18. */
  /** Null: the general rate in force, whatever it is on the day of the sale. */
  taxRate?: number | null;
  exciseRate?: number;
  /** A fixed tax of the catalogue charged per unit (FAC-TX-01). */
  exciseTaxId?: string | null;
  fiscalItemCode?: string | null;

  /** The code on the packaging (EAN/UPC/GTIN), unique among the tenant's products. */
  barcode?: string | null;
  /**
   * The item's code in the shop's scales (1–6 digits, kept without leading zeros): a label printed
   * by a scale carries it, and the till finds the item by it (doc 15, V6).
   */
  scalePlu?: string | null;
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

/** One packaging of a product: what one of a unit holds of its stock unit (INV-14). */
export interface ProductUnitConversion {
  unitOfMeasure: string;
  factor: number;
}
