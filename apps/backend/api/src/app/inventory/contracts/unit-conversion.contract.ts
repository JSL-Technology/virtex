import { roundAmount } from '../../common/money';

/**
 * Units of measure that convert (audit 2026-11-07, INV-14): what another module sees of them.
 *
 * Inventory owns products, their stock unit, their packagings and the catalogue of units, so it
 * alone says how many stock units one unit of a line holds. Sales, purchasing and payables ask
 * when they write a line, keep the answer on the line (`stock_factor`) and hand it back when stock
 * moves — so what a document moves never depends on a packaging edited after it was written.
 */

/** One line asking: this product, in this unit. */
export interface UnitConversionRequest {
  /** `null` for a free-text line: nothing is stocked, nothing converts. */
  productId: string | null | undefined;
  /** The line's unit; omitted, the product's default for `purpose`, else its stock unit. */
  unitOfMeasure?: string | null;
  /** Which default an omitted unit takes: the product's sales or purchase unit. */
  purpose?: 'sales' | 'purchase';
}

/** The answer, in the order asked. */
export interface ResolvedUnit {
  /** The unit the line is in, upper case. */
  unitOfMeasure: string;
  /** The product's stock unit; the line's own for a free-text line. */
  stockUnit: string;
  /** Stock units in one `unitOfMeasure`; 1 when the two are the same. */
  factor: number;
}

/**
 * Resolves the unit of document lines. Refused — `uom.errors.no_conversion` — when a product line
 * names a unit that does not convert to the product's stock unit, and `uom.errors.unknown_unit`
 * when it names a unit nobody defined. Reads committed catalogue data only: it takes no manager.
 */
export abstract class UnitConversionPort {
  abstract resolve(organizationId: string, requests: ReadonlyArray<UnitConversionRequest>): Promise<ResolvedUnit[]>;
}

/**
 * `quantity` of a line in stock units, at the six decimals stock quantities are kept in and rounded
 * as every figure is (`common/money`). A missing or non-positive factor is 1: the line is in the
 * stock unit.
 */
export function toStockQuantity(quantity: number, factor: number | null | undefined): number {
  const f = Number(factor) > 0 ? Number(factor) : 1;
  return f === 1 ? roundAmount(Number(quantity), 6) : roundAmount(Number(quantity) * f, 6);
}

/** A cost or price per unit of the line, per stock unit instead. */
export function perStockUnit(amountPerUnit: number, factor: number | null | undefined): number {
  const f = Number(factor) > 0 ? Number(factor) : 1;
  return f === 1 ? Number(amountPerUnit) : roundAmount(Number(amountPerUnit) / f, 6);
}

/** A cost or price per stock unit, per unit of the line instead. */
export function perLineUnit(amountPerStockUnit: number, factor: number | null | undefined): number {
  const f = Number(factor) > 0 ? Number(factor) : 1;
  return f === 1 ? Number(amountPerStockUnit) : roundAmount(Number(amountPerStockUnit) * f, 6);
}
