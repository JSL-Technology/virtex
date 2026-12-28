/** The tax rates an invoice of a date may carry, as fractions. */
export interface SalesTaxRates {
  /** What each line's selector offers, highest first. */
  taxRates: number[];
  /**
   * What a new line starts with: the country's general rate in force that day, never the highest of
   * `taxRates`. Null while the company has none.
   */
  standardTaxRate: number | null;
}
