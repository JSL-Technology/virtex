/** What stock, and the documents that move it, can be. */

/**
 * Whether the item is a good or a service.
 *
 * Every fiscal regime the product targets asks for this per line — the DGII's
 * `IndicadorBienoServicio`, the 606/607 split between "monto facturado en bienes" and "en
 * servicios", Mexico's CFDI `ClaveProdServ`. The catalogue had no such attribute, so every e-CF was
 * transmitted declaring goods, including a consultancy hour.
 */
export enum ProductKind {
  GOOD = 'GOOD',
  SERVICE = 'SERVICE',
}
export type ProductKindValue = `${ProductKind}`;

/** Whether a product is still in the catalogue. */
export enum ProductStatus {
  ACTIVE = 'Active',
  INACTIVE = 'Inactive',
}
export type ProductStatusValue = `${ProductStatus}`;

/** How a product is followed through the warehouse: by quantity alone, by lot, or piece by piece. */
export enum TrackingMethod {
  NONE = 'NONE',
  LOT = 'LOT',
  SERIAL_NUMBER = 'SERIAL_NUMBER',
}
export type TrackingMethodValue = `${TrackingMethod}`;

/**
 * How a line is treated for consumption tax. The distinction is not cosmetic: the DGII's
 * `IndicadorFacturacion` has separate codes for "taxed at the standard rate", "taxed at the reduced
 * rate", "zero-rated" (exports, which carry the right to deduct input tax) and "exempt" (which does
 * not), and the 606/607 reports separate them too. Collapsing all of them onto a 0 % rate — which
 * is what a single `taxRate` field forces — misstates the return.
 */
export enum TaxTreatment {
  /** Levied at the market's standard or reduced rate; the rate is on the line. */
  TAXED = 'TAXED',
  /** Rate of zero WITH right to deduct input tax: exports, certain basic goods. */
  ZERO_RATED = 'ZERO_RATED',
  /** Outside the scope of the tax: no output tax, no right to deduct. */
  EXEMPT = 'EXEMPT',
}
export type TaxTreatmentValue = `${TaxTreatment}`;

/** Where a document that moves stock, an adjustment or a transfer, stands. */
export enum StockDocumentStatus {
  DRAFT = 'DRAFT',
  POSTED = 'POSTED',
  CANCELLED = 'CANCELLED',
}
export type StockDocumentStatusValue = `${StockDocumentStatus}`;

/**
 * Whether a lot may leave for a customer.
 *
 * - `ACTIVE`: it may, unless it has expired.
 * - `QUARANTINE`: held — awaiting inspection, or a doubt about it (V12 releases it). Counts,
 *   write-offs, returns to the supplier and a transfer that names it (to a quarantine area) may
 *   still move it; a sale or a production issue may not, and no document takes it by FEFO.
 * - `RECALLED`: withdrawn from sale for good. Its goods can only be written off or sent back.
 */
export enum StockLotStatus {
  ACTIVE = 'ACTIVE',
  QUARANTINE = 'QUARANTINE',
  RECALLED = 'RECALLED',
}
export type StockLotStatusValue = `${StockLotStatus}`;

/** What happened to a lot's standing. */
export enum StockLotEventKind {
  QUARANTINED = 'QUARANTINED',
  RELEASED = 'RELEASED',
  RECALLED = 'RECALLED',
  DATES_CORRECTED = 'DATES_CORRECTED',
}
export type StockLotEventKindValue = `${StockLotEventKind}`;

/**
 * How a reservation ended, or that it has not.
 *
 * - `OPEN`: part of it is still set aside (`quantityOpen > 0`).
 * - `FULFILLED`: the goods left for the document that reserved them (all of it consumed, or what
 *   was not consumed released when the document was issued).
 * - `RELEASED`: given back without leaving: the customer said no, the draft was discarded.
 * - `TRANSFERRED`: passed on to the document this one became — an accepted quote's to the invoice
 *   made from it, which holds the goods in a row of its own. The quote's row stays as the record
 *   that it held them, and until when.
 */
export enum StockReservationStatus {
  OPEN = 'OPEN',
  FULFILLED = 'FULFILLED',
  RELEASED = 'RELEASED',
  TRANSFERRED = 'TRANSFERRED',
}
export type StockReservationStatusValue = `${StockReservationStatus}`;

/** Why stock moved. The product's ledger names each line by it. */
export const STOCK_MOVEMENT_TYPES = [
  'OPENING',
  'PURCHASE_RECEIPT',
  'PURCHASE_RETURN',
  'SALE_DISPATCH',
  'SALE_RETURN',
  'ADJUSTMENT',
  'REVALUATION',
  'TRANSFER_OUT',
  'TRANSFER_IN',
  'PRODUCTION_ISSUE',
  'PRODUCTION_RECEIPT',
] as const;
export type StockMovementType = (typeof STOCK_MOVEMENT_TYPES)[number];

/** The kardex columns that sort (QA R3-B02). */
export const STOCK_MOVEMENT_SORTS = ['date', 'product', 'warehouse', 'type', 'reference', 'quantity', 'cost'] as const;
export type StockMovementSort = (typeof STOCK_MOVEMENT_SORTS)[number];

/** What the list of stock can be narrowed to: what is running out, and what already has. */
export const STOCK_LEVELS = ['low', 'out'] as const;
export type StockLevel = (typeof STOCK_LEVELS)[number];

/** On whose side the document that moved the stock is. */
export const STOCK_PARTY_KINDS = ['customer', 'supplier'] as const;
export type StockPartyKind = (typeof STOCK_PARTY_KINDS)[number];

/**
 * What to do when a count's balance moved between counting and posting.
 *
 * - `apply_count`: the shelf holds what was counted; the change is taken against today's balance.
 * - `keep_difference`: what was found missing (or extra) when counting is what is booked; the
 *   movements since are left as they are.
 *
 * Omitted, a moved balance refuses the posting and reports every line that moved.
 */
export const BALANCE_CHANGE_DECISIONS = ['apply_count', 'keep_difference'] as const;
export type BalanceChangeDecision = (typeof BALANCE_CHANGE_DECISIONS)[number];

/** Why a product of the catalogue looks like the one in the picture. */
export const PRODUCT_MATCH_REASONS = ['barcode', 'name', 'image'] as const;
export type ProductMatchReason = (typeof PRODUCT_MATCH_REASONS)[number];

/** The categories the catalogue groups units by; a company unit joins one of them. */
export const UNIT_CATEGORIES = ['Units', 'Weight', 'Length', 'Area', 'Volume', 'Time'] as const;
export type UnitCategory = (typeof UNIT_CATEGORIES)[number];

/** Whose the unit is: every company's, or this one's. */
export const UNIT_SCOPES = ['platform', 'company'] as const;
export type UnitScope = (typeof UNIT_SCOPES)[number];

/** Whether a price list is being written, in force, or put away. */
export enum PriceListStatus {
  DRAFT = 'Draft',
  ACTIVE = 'Active',
  INACTIVE = 'Inactive',
}

/** Where the price of a line came from. */
export const PRICE_SOURCES = ['PRICE_LIST', 'CATALOGUE', 'NONE'] as const;
export type PriceSource = (typeof PRICE_SOURCES)[number];
