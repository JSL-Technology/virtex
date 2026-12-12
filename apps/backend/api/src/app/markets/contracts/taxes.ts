import type { CoverageLine } from './coverage';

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
  coverage: {
    /** Whether the product determines the market's tax on a sale. */
    taxDetermination: CoverageLine;
    /** Whether the product applies the market's withholding. */
    withholding: CoverageLine;
  };
}
