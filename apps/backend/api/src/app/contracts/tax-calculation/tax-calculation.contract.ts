import type { PurchaseTaxLineInput, PurchaseTaxResult } from '@virtex/shared/types';
import type { EntityManager } from 'typeorm';

/**
 * The tax arithmetic of every document, as a contract (ARQ-05).
 *
 * ## Why one engine, behind a contract
 *
 * The engine that computes a document's tax lived inside Invoices. Sales used it; Purchasing could
 * not without depending on Sales, so it multiplied `amount × taxRate` with whatever rate the
 * request carried — no check against the company's catalogue, no rule of rounding per currency —
 * and the purchasing screens summed totals in the browser. A purchase's input tax, which is what
 * the company deducts and declares, rested on a number the client chose.
 *
 * The engine now belongs to Taxes (`taxes/contracts/tax-engine.ts`), and this contract is how the
 * documents of every module reach it inside their own transaction: the rates in force are read
 * under the tenant the document is written under, on the document's date. `TaxesModule` binds it.
 *
 * ## An abstract class, not an interface
 *
 * So that it is its own injection token: a module that prices documents cannot boot without the
 * engine — it fails at start, not on the first purchase.
 */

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

export interface TaxableLineInput {
  quantity: number;
  /** Unit price, before discount, exclusive of tax. */
  unitPrice: number;
  /** Line discount as a fraction (0.10 = 10 %). */
  discountRate?: number;
  taxTreatment: TaxTreatment;
  /** Consumption-tax rate as a fraction. Ignored unless the treatment is TAXED. */
  taxRate: number;
  /** Excise (ISC) rate as a fraction. */
  exciseRate?: number;
  /**
   * A fixed tax per unit, in the document's currency (FAC-TX-01): a specific excise per bottle or
   * litre. Charged as `quantity × amount` beside the ad-valorem excise, and like it inside the
   * consumption-tax base. Charged whatever the treatment: an exempt good can carry a specific tax.
   */
  exciseUnitAmount?: number;
  /**
   * The line's excises as its market computes them (the Dominican ISC by its Table I code: audit
   * 2026-12-12, N-03). In place of `exciseRate` and `exciseUnitAmount`, never beside them: each
   * component is charged on its own and only those `inConsumptionTaxBase` are added to the base the
   * consumption tax is charged on, which is how the DGII computes the ITBIS of an item that bears
   * codes 001–005 (outside) or 006–039 (inside).
   */
  exciseComponents?: readonly ExciseComponentInput[];
  isService: boolean;
}

export interface ExciseComponentInput {
  code: string;
  /** As the authority prints it: a percentage, or the amount in force of a specific excise. */
  printedRate: number;
  /** Fraction of the line's taxable base. */
  rateOnBase: number;
  /** Amount per unit sold, in the document's currency. */
  perUnitAmount: number;
  inConsumptionTaxBase: boolean;
}

/** One excise charged on a line, rounded, as the document records it. */
export interface ComputedExcise {
  code: string;
  printedRate: number;
  amount: number;
  inConsumptionTaxBase: boolean;
}

export interface DocumentTaxInput {
  /** ISO 3166-1 alpha-2 of the issuing organization; drives which rates are legal. */
  countryCode: string | null | undefined;
  /** ISO 4217 code of the document, which fixes the rounding precision. */
  currencyCode: string;
  /**
   * The rates in the tenant's own tax catalogue, as fractions.
   *
   * Accepted alongside the country's table, not instead of it. The catalogue is seeded from that
   * table at provisioning and editable afterwards — it is how a tenant states a reduced rate for a
   * specific good, or a rate decreed between releases — and nothing in the calculation path read
   * it, so a rate the tenant had deliberately configured was rejected as one its country does not
   * levy.
   */
  tenantTaxRates?: readonly number[];
  /**
   * The national rates in force on the document's date, from `statutory_tax_rates` (audit
   * 2026-11-07, LOC-06): `null` where the market has no national table, `[]` where nothing is in
   * force on that date. When omitted (pure calculations with no date, the unit tests) the rates
   * of the market's tax scheme — today's — apply; every document the service issues passes them.
   */
  statutoryTaxRates?: readonly number[] | null;
  /** The document's date, named in the refusal when no rate is in force on it. */
  taxDate?: string;
  lines: readonly TaxableLineInput[];
  /**
   * Commercial discount on the whole document, as a fraction of the post-line-discount subtotal.
   *
   * It is prorated across the lines and **reduces the taxable base**, which is what a commercial
   * discount granted at the moment of invoicing does in every regime this product sells into. It
   * used to be subtracted from the face total only, after the tax had already been accumulated on
   * the undiscounted line subtotals: a 100 000 invoice with 10 % document discount charged 18 000
   * of ITBIS where 16 200 was due. The customer was overcharged, the return overstated the tax, and
   * the e-CF could not validate — the DGII recomputes `ITBIS = MontoGravado × tasa`, and
   * `MontoGravado` is `taxedTotal`, which is now net of the discount.
   *
   * A financial discount for early settlement is a different thing, is granted after the document
   * exists, and belongs on the collection (`CustomerPaymentLine.discount`), not here.
   */
  documentDiscountRate?: number;
  /** Legally mandated service charge (propina legal), as a fraction. Never part of the tax base. */
  serviceChargeRate?: number;
  /** Fraction of the output tax the buyer withholds at source. */
  taxWithholdingRate?: number;
  /** Fraction of the taxable base withheld as income tax at source. */
  incomeTaxWithholdingRate?: number;
}

export interface ComputedLine {
  /** quantity × unitPrice, before discount. */
  gross: number;
  /** Line-level discount. */
  discountAmount: number;
  /** gross − line discount. Not the tax base: the document discount comes off it. */
  subtotal: number;
  /** This line's share of the document-level discount, allocated by largest remainder. */
  documentDiscountAmount: number;
  /** What tax and excise are actually charged on: `subtotal − documentDiscountAmount`. */
  taxableBase: number;
  taxAmount: number;
  exciseAmount: number;
  /** The part of `exciseAmount` the consumption tax was charged on. */
  exciseInTaxBase: number;
  /** Each excise of the line, where the market computed them by code; empty otherwise. */
  excises: ComputedExcise[];
  taxRate: number;
  taxTreatment: TaxTreatment;
  isService: boolean;
}

export interface ComputedDocument {
  lines: ComputedLine[];
  /** Sum of line subtotals, before the document discount. */
  subtotal: number;
  /** Document-level discount only; line discounts are already inside `subtotal`. */
  discountTotal: number;
  /**
   * The taxed and exempt **bases**, net of the document discount.
   *
   * These are what the fiscal reports and the e-CF carry as `MontoGravado` / `MontoExento`, and
   * what the authority multiplies by the rate to check the tax. They are therefore net of every
   * discount, not just the line ones.
   */
  taxedTotal: number;
  exemptTotal: number;
  /** Goods and services bases, also net of the document discount, for the 606/607 split. */
  goodsTotal: number;
  servicesTotal: number;
  tax: number;
  excise: number;
  serviceCharge: number;
  taxWithheld: number;
  incomeTaxWithheld: number;
  /** Face value: subtotal − documentDiscount + tax + excise + serviceCharge. */
  total: number;
  /** What the customer owes: total − amounts withheld at source. */
  netReceivable: number;
}

/** Every rate a document dated `taxDate` may carry, as the engine validates them. */
export interface RatesInForce {
  /** ISO 3166-1 alpha-2 of the company; drives which national rates are legal. */
  countryCode: string | null;
  /** The company's own catalogue, as fractions, in force on the date. */
  tenantTaxRates: number[];
  /** The national table on the date: `null` where the market has none. */
  statutoryTaxRates: number[] | null;
  taxDate: string;
}

// The shapes a purchase is priced in travel between the API and the client: one definition, in
// `@virtex/shared/types`, so the form reads exactly what the engine returns.
export type { PurchaseTaxLineInput, PurchaseTaxLine, PurchaseTaxResult } from '@virtex/shared/types';
export abstract class TaxCalculation {
  /** The rates a document of the company dated `date` may carry (national table and catalogue). */
  abstract ratesOn(manager: EntityManager, organizationId: string, date: string): Promise<RatesInForce>;

  /** A whole document, computed by the engine: pure, the same arithmetic for every module. */
  abstract computeDocument(input: DocumentTaxInput): ComputedDocument;

  /**
   * A purchasing document's lines and totals. Each line's rate comes from the catalogue tax it
   * names or is checked against the rates in force on `date`; every amount is rounded to the
   * currency's minor units and every total is the sum of rounded parts.
   */
  abstract computePurchase(
    manager: EntityManager,
    organizationId: string,
    document: { date: string; currencyCode: string; lines: readonly PurchaseTaxLineInput[] },
  ): Promise<PurchaseTaxResult>;

  /**
   * A retail sale — the till's ticket — priced by the engine at the rates in force on `date`, in
   * `currencyCode`'s minor units. A line at no rate is exempt. The till shows the same figures
   * through `priceRetailLines` (`@virtex/shared/types`), held to this by a parity test.
   *
   * `alreadyCharged`: a sale a till rang offline, whose customer already paid and holds its
   * comprobante. The arithmetic is the same, but the rate each line carries is the one charged and
   * is recorded as it was, not refused: a sale that happened is never left off the books for a rate
   * since changed. The caller says so where it differs from the catalogue.
   */
  abstract computeSale(
    manager: EntityManager,
    organizationId: string,
    sale: { date: string; currencyCode: string; lines: readonly SaleLineInput[]; alreadyCharged?: boolean },
  ): Promise<ComputedDocument>;
}

/** A line of a retail sale, as the engine prices it. */
export interface SaleLineInput {
  quantity: number;
  unitPrice: number;
  /** As a fraction; 0 is exempt. */
  taxRate: number;
  isService: boolean;
}
