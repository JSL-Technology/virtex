/** The tax rates a purchase of a date may carry, as fractions. */
export interface PurchaseTaxRates {
  /** What each line's selector offers, highest first. Empty where a purchase has no list: the rate is typed. */
  taxRates: number[];
  /**
   * What a line that says none carries: none from a supplier abroad, else the general rate of that day.
   * Null while the company has none.
   */
  usualTaxRate: number | null;
}
