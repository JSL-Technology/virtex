/** One product or one customer, with what it sold and what it cost. */
export interface ProfitabilityRow {
  id: string;
  /** SKU for a product, tax id for a customer. Null for a line that names no product. */
  code: string | null;
  /** What was sold without identifying the buyer is the company's final consumer's. */
  name: string;
  unitsSold: number;
  totalRevenue: number;
  totalCost: number;
  grossProfit: number;
  /** Percentage of revenue, or null when nothing was sold. */
  grossMargin: number | null;
}

export interface ProfitabilityReport {
  period: { startDate: string; endDate: string };
  /** The books' currency. Every figure is stated in it. */
  currency: string;
  rows: ProfitabilityRow[];
  totals: Pick<ProfitabilityRow, 'unitsSold' | 'totalRevenue' | 'totalCost' | 'grossProfit' | 'grossMargin'>;
  /**
   * Lines that earned revenue at no recorded cost, so their margin overstates the truth.
   *
   * Counted rather than hidden: a product sold before its cost was set shows a 100 % margin, and a
   * reader who is not told will act on it.
   */
  linesWithoutCost: number;
}
