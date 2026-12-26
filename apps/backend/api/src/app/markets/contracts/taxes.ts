import type { CoverageLine } from './coverage';
import type { FiscalFieldSpec } from './identity';

/**
 * How a market taxes a sale: its consumption taxes, whether a buyer withholds, and the legal
 * service charge where one exists.
 */

/** How a market's consumption tax is expressed. */
export type MarketTaxModel =
  /** A national rate table (ITBIS, IVA, IGV): the tenant's tax catalogue holds the rates. */
  | 'NATIONAL_RATES'
  /** No national rate: the rate is the sum of the jurisdictions the sale is sourced to. */
  | 'BY_JURISDICTION';

/** How a tax amount is computed. The taxes module maps it onto `taxes.type`. */
export type TaxComputation = 'PERCENTAGE' | 'FIXED';

/** A consumption tax a new company starts with. */
export interface MarketTax {
  /** Shown in the tenant's tax list, in the market's own terminology. */
  name: string;
  /** Percentage points. `18` means 18 %. */
  rate: number;
  computation: TaxComputation;
  /** What the tax is: VAT, sales tax, excise. Descriptive; never written to an enum column. */
  regime: string;
}

export interface MarketTaxScheme {
  taxes: readonly MarketTax[];
  /**
   * True when the market's tax base cannot be expressed as a national rate and the tenant must
   * configure it during onboarding. A zero-rate placeholder would be worse than nothing: it looks
   * configured.
   */
  configurationRequired: boolean;
  /** Shown to the tenant when `configurationRequired`; says precisely what is missing. */
  configurationNote?: string;
  /**
   * Whether a sale into a jurisdiction where the seller is not registered carries no tax. True
   * only where that is the law (a seller without nexus collects nothing); everywhere else an
   * unconfigured jurisdiction blocks issuing instead of producing a zero.
   */
  noRegistrationMeansNoTax?: boolean;
}

/** What a withholding is levied on. */
export type WithholdingKind =
  /** A share of the output consumption tax on the document. */
  | 'VAT'
  /** A share of the taxable base, on account of the seller's income tax. */
  | 'INCOME';

/**
 * A party's fiscal classification — the fact that decides whether a buyer withholds and at what
 * rate. Assigned by the tax authority, not inferred by the product: a company is a designated
 * withholding agent because it appears on the authority's list, and nothing on the customer record
 * can establish that. Recorded on customers, suppliers and the tenant's own settings.
 */
export enum TaxpayerType {
  /** A natural person, not registered as a business. */
  INDIVIDUAL = 'INDIVIDUAL',
  /** A company, ordinary regime. */
  COMPANY = 'COMPANY',
  /**
   * A taxpayer the authority has designated a withholding agent. The designation is published; it is
   * not derived from size.
   */
  WITHHOLDING_AGENT = 'WITHHOLDING_AGENT',
  /** The State and its dependencies, which withhold on their own account. */
  GOVERNMENT = 'GOVERNMENT',
  /** A party outside the country. Exports are generally zero-rated and nothing is withheld here. */
  FOREIGN = 'FOREIGN',
}

/** {@link TaxpayerType} as its string values, for market data. */
export type WithholdingPartyType = `${TaxpayerType}`;

/** What is being sold, which several regimes distinguish. */
export type WithholdingScope = 'SERVICES' | 'GOODS' | 'ANY';

export interface MarketWithholdingRegime {
  /** Stable identifier recorded on the document, so a filing can be traced to the rule applied. */
  code: string;
  kind: WithholdingKind;
  /** As a fraction: of the output tax for `VAT`, of the taxable base for `INCOME`. */
  rate: number;
  payers: readonly WithholdingPartyType[];
  /** The seller classifications it applies to. Absent means any. */
  payees?: readonly WithholdingPartyType[];
  scope: WithholdingScope;
  /** What the tenant sees, in the market's own terminology. */
  label: string;
  /** The instrument that establishes it, so an advisor can confirm it in one lookup. */
  legalBasis: string;
  /** The period the regime applies in. Open bounds are null. */
  effectiveFrom: string | null;
  effectiveTo: string | null;
  /**
   * The kind of service the regime is limited to, by a code of the market's own
   * `MarketWithholding.serviceCategories`. Applies only to a document that states it: the
   * Dominican Norma General 02-05 withholds 30 % of the ITBIS on professional services and on the
   * rental of movable goods between companies, not on every service, and no product line says
   * which one a service is — the person recording the purchase does. Absent means any service.
   */
  serviceCategory?: string;
  /**
   * Not applied, from `effectiveFrom`, when the payee is a company that invoiced the operation with
   * an electronic fiscal document — which only an issuer the authority authorised can issue. The
   * Dominican Norma General 02-2026 lifts the withholding of Norma General 02-05 in that case.
   */
  waivedForElectronicCompanyPayee?: { effectiveFrom: string; legalBasis: string };
  /**
   * Not applied, from `effectiveFrom`, when the payee — of ANY classification — invoiced the
   * operation with an electronic fiscal document. The Dominican State's 5 % income-tax withholding
   * (Código Tributario art. 309 lit. e) is not made to a supplier authorised as an electronic issuer
   * (Ley 32-23; DGII Consulta 14-2024 and Comunidad de Ayuda CA70).
   */
  waivedForElectronicPayee?: { effectiveFrom: string; legalBasis: string };
  /**
   * Limits the regime to a payee that is, or is not, registered with the tax authority (a natural
   * person with a valid tax identifier on record). The Dominican State withholds 5 % from a
   * registered supplier and 15 % from an unregistered natural person (art. 309 lits. b, e and f;
   * DGII CA70). Absent means either. More specific than the same regime without it.
   */
  payeeRegistration?: 'REGISTERED' | 'UNREGISTERED';
  /**
   * Limits the regime to a payee under a tax regime of its own, by a code of the market's
   * `MarketWithholding.partyTaxRegimes`: whoever buys from a Dominican taxpayer under the RST
   * withholds all of its ITBIS (Decreto 265-19, art. 9, párrafo II). It is about who the payee is
   * and not about what it sells, so it is the most specific of the regimes that match.
   */
  payeeTaxRegime?: string;
  /**
   * Not applied by a payer under one of these tax regimes (`MarketWithholding.partyTaxRegimes`): a
   * Dominican company under the RST withholds income tax and no ITBIS from anyone.
   */
  exceptPayerTaxRegimes?: readonly string[];
  /**
   * Limits the regime to a payer known to be a registered taxpayer. The company that records a
   * purchase is one; a customer who is a natural person may be a consumer, and nothing on the
   * record says otherwise, so on a sale it is not one.
   */
  payerRegistration?: 'REGISTERED';
  /**
   * A regime for a payment ABROAD, limited to what the payment is for, by a code of the market's
   * `MarketWithholding.foreignConcepts`. A regime that names one applies only to a payee established
   * outside the market, and only when the purchase states that concept; a regime that names none
   * never applies to such a payee — a domestic table is not the rule for a payment abroad.
   */
  foreignConcept?: string;
  /**
   * Applies only to a payment whose base, in the market's currency, EXCEEDS this amount: the
   * Dominican 30 % on payments abroad over RD$1,000 million (Ley 30-26, art. 20). More specific than
   * the same regime without a threshold.
   */
  minimumBaseAmount?: number;
}

/** A kind of service a market's withholding distinguishes, offered for a document to state. */
export interface WithholdingServiceCategory {
  code: string;
  label: string;
  labelKey: string;
}

/**
 * A tax regime of its own that a taxpayer may be under and that changes what is withheld from it,
 * or by it: the Dominican «Régimen Simplificado de Tributación» (RST). The authority grants it, so
 * it is recorded on the customer or the supplier and never inferred.
 */
export interface PartyTaxRegime {
  /** Stored on the party (`customers.tax_regime`, `suppliers.tax_regime`). */
  code: string;
  label: string;
  labelKey: string;
  /**
   * Whether a taxpayer under it credits the consumption tax of its purchases against the one it
   * charges. False: every purchase's tax is cost to it, whatever the document.
   */
  creditsPurchaseTax: boolean;
}

export interface MarketWithholding {
  /**
   * Withholding at source exists in the market: the buyer may withhold part of the tax or of the
   * price and remit it for the seller. Drives the withholding fields of invoices and bills and the
   * taxpayer classification of customers and suppliers.
   */
  applies: boolean;
  regimes: readonly MarketWithholdingRegime[];
  /**
   * True when the market's withholding cannot be expressed as a national table, so nothing is
   * applied until the tenant configures its own regimes.
   */
  configurationRequired: boolean;
  /** Shown when `configurationRequired`, naming precisely what has to be set up. */
  configurationNote?: string;
  /** The kinds of service its regimes are limited to (`MarketWithholdingRegime.serviceCategory`). */
  serviceCategories?: readonly WithholdingServiceCategory[];
  /**
   * What a payment abroad may be for, as the market's regimes for payments abroad distinguish it
   * (`MarketWithholdingRegime.foreignConcept`). Absent: the product withholds nothing abroad.
   */
  foreignConcepts?: readonly WithholdingServiceCategory[];
  /** The tax regimes a customer or a supplier may be recorded under. Absent: the market has none. */
  partyTaxRegimes?: readonly PartyTaxRegime[];
  /**
   * The one of {@link partyTaxRegimes} the company itself is under, from what it declared to the
   * market's authority (`organizations.fiscal_profile`); null when it is under none.
   */
  ownTaxRegime?(fiscalProfile: Readonly<Record<string, unknown>>): string | null;
}

/**
 * How an excise (a selective tax on particular goods or services: alcohol, tobacco, insurance,
 * telecommunications) is computed, as the market's authority states it.
 *
 * - `PERCENT_OF_PRICE`: a percentage of the line's taxable base (a 10 % tax on telecom services).
 * - `SPECIFIC`: an amount per physical unit the authority defines (per litre of absolute alcohol,
 *   per pack of twenty cigarettes), adjusted by decree. The amount in force comes from the market's
 *   official dated catalogue where it covers the document's date (`MarketExcise.specificCoverage`),
 *   otherwise from the FIXED tax of the tenant's catalogue that the product names.
 * - `AD_VALOREM`: a percentage of a reference price the authority defines (the retail price), not of
 *   the price on the line.
 */
export type MarketExciseKind = 'PERCENT_OF_PRICE' | 'SPECIFIC' | 'AD_VALOREM';

/** One excise of the market's catalogue, under the code its e-invoicing schema gives it. */
export interface MarketExciseTax {
  /** The authority's own code (Table I of the DGII: `002`, `006`, `023`…). */
  code: string;
  /** The authority's own words for it. */
  label: string;
  kind: MarketExciseKind;
  /** What it is levied on, for grouping in a form: alcohol, tobacco, a service. */
  family: 'ALCOHOL' | 'TOBACCO' | 'SERVICE' | 'VEHICLE';
  /**
   * The statutory rate as a fraction, where the law fixes it (`PERCENT_OF_PRICE`, `AD_VALOREM`).
   * Absent for `SPECIFIC`, whose amount varies by period (see `MarketExciseInput.specificRate`).
   */
  rate?: number;
  /**
   * True when the consumption tax (ITBIS, IVA) is charged on top of this excise: the excise is part
   * of its base. The DGII counts ISC codes 006–039 in the ITBIS base and codes 001–005 outside it
   * (Formato e-CF, field 101).
   */
  inConsumptionTaxBase: boolean;
  legalBasis: string;
}

/** What the market needs to compute a line's excise. Amounts are in the document's currency. */
export interface MarketExciseInput {
  /** The product's excise attributes, as `productFields` declares them. */
  attributes: Readonly<Record<string, unknown>>;
  quantity: number;
  /** Unit price before discount, exclusive of tax. */
  unitPrice: number;
  /** The line's unit of measure, as the catalogue spells it (`L`, `GRANEL`, `UND`). */
  unitOfMeasure: string | null;
  /**
   * The tenant's amount for a `SPECIFIC` excise, in the books' currency: the FIXED tax the product
   * names, null when it names none. Used only for a date the market's official catalogue does not
   * cover; where it does, the official amount is charged instead.
   */
  specificRate: number | null;
  /** The document's issue date (ISO): which period's amounts are in force. */
  date: string;
  /** Units of the books' currency per unit of the document's. 1 for a document in the books' currency. */
  exchangeRate: number;
  /** The line's position on the document, counted from 1, for a refusal to name it. */
  line?: number;
}

/**
 * One excise charged on a line, in the form the tax engine applies it: a rate on the line's taxable
 * base, an amount per unit, or both.
 */
export interface MarketExciseComponent {
  code: string;
  /** The rate as the authority prints it: a percentage (`10`) or, for a `SPECIFIC`, the amount in force. */
  printedRate: number;
  /** Fraction of the line's taxable base. */
  rateOnBase: number;
  /** Amount per unit sold, in the document's currency. */
  perUnitAmount: number;
  inConsumptionTaxBase: boolean;
}

export type MarketExciseResult =
  | {
      ok: true;
      components: MarketExciseComponent[];
      /**
       * The attributes the e-invoice states for the line (degrees of alcohol, reference quantity,
       * reference price…), already validated: snapshotted on the line as they were sold.
       */
      attributes: Record<string, string | number>;
    }
  | { ok: false; messageKey: string; params?: Record<string, string | number> };

/** The market's excises: its catalogue, what a product must say about them, and how they are computed. */
export interface MarketExcise {
  taxes: readonly MarketExciseTax[];
  /**
   * The excise attributes a product carries, stored under these keys in `products.fiscal_codes`.
   * Declared as data so the product form renders them and the server validates them from one source.
   */
  productFields: readonly FiscalFieldSpec[];
  /** True when the product's attributes make it subject to one of the market's excises. */
  appliesTo(attributes: Readonly<Record<string, unknown>> | null | undefined): boolean;
  /** Validates a product's attributes before they are stored. Null when they are consistent. */
  validateAttributes(attributes: Readonly<Record<string, unknown>>): { messageKey: string; params?: Record<string, string | number> } | null;
  compute(input: MarketExciseInput): MarketExciseResult;
  /**
   * The first and last day the market's official catalogue of `SPECIFIC` amounts covers (audit
   * 2026-12-13, R-07), where the market carries one. A date outside it falls back to the tenant's
   * fixed tax; the application warns when today is already outside.
   */
  specificCoverage?: () => { from: string; to: string };
}

export interface MarketTaxes {
  model: MarketTaxModel;
  /** Catalogue key of the tax's generic name in the market («Sales tax», «IVA»…). */
  nameKey: string;
  /**
   * The name of the principal consumption tax, as the ledger names its accounts: «ITBIS», «IVA»,
   * «Sales Tax», «Tributos». Declared even where no tax is seeded.
   */
  principalTaxName: string;
  scheme: MarketTaxScheme;
  withholding: MarketWithholding;
  /**
   * The legal service charge the market levies on hospitality sales, as a fraction; zero where it
   * levies none.
   */
  serviceChargeRate: number;
  /**
   * The calendar days after a sale within which a credit note still gives the tax back. A note
   * issued later refunds the price only: the tax the sale bore stays declared, and the note says so
   * (the Dominican Republic: 30 days, Reglamento 293-11 arts. 8 and 28, Código Tributario art. 338).
   * Absent: a credit note always refunds the tax it credits.
   */
  creditNoteTaxRefundWindowDays?: { days: number; legalBasis: string };
  /**
   * The market's excises, where the product computes them. Absent: a product's excise is the
   * tenant's own (a rate and a fixed tax per unit), charged inside the consumption-tax base.
   */
  excise?: MarketExcise;
  coverage: {
    /** Whether the product determines the market's tax on a sale. */
    taxDetermination: CoverageLine;
    /** Whether the product applies the market's withholding. */
    withholding: CoverageLine;
  };
}
